import type { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { normalizedDomain, upsertRecord } from '../db/upsert';
import { findIndustry, industryAliases, industrySlug, organizationForEvent } from '../db/identities';
import { industryResearchScanned } from '../db/industryResearch';
import { exportWorkspaceState, gitSync, gitWorkspaceStatus } from '../workspace/sync';
import { readPack, writePack } from '../workspace/packLoader';
import { buildPromptContext, type PromptFocus } from './promptContext';
import { executeClaudeWithMeta } from './adapter';
import { enrichFieldNote, firsthandQuote, mentions, mentionsRole } from './fieldNote';
import { workspaceDate } from '../shared/dates';
import type { GeographyMode, IndustryResearch, IndustryResearchPlaybook } from '../shared/types';
import {
  buildPlaybookPrompt,
  onboardingSchema,
  copilotSchema,
  macroScanSchema,
  noteResearchSchema,
  playbookNames,
  reasoningEffortForPlaybook,
  timeoutMsForPlaybook,
  researchSchema,
  schemaForPlaybook,
  type FieldNote,
  type PlaybookName,
} from './playbooks';
import { collectCensusForIndustries, persistCensusComparison, type CensusIndustry } from '../ingest/censusCbp';
import { defaultWeights, recomputeAssessments, type Dimensions } from '../shared/scoring';

type Research = z.infer<typeof researchSchema>;
type Onboarding = z.infer<typeof onboardingSchema>;
type RunEvent = { runId: string; type: string; [key: string]: unknown };
type IndustryTarget = { id: string; name: string };
type Job = {
  id: string;
  name: PlaybookName;
  input: unknown;
  abort: AbortController;
  status: 'queued' | 'running' | undefined;
  industry?: IndustryTarget;
  macroIndustryIds?: Set<string>;
};

const industryTargetSchema = z.object({
  industry_id: z.string().trim().min(1).nullish(),
  industry: z.string().trim().min(1).nullish(),
});

function isIndustryResearch(name: PlaybookName): name is IndustryResearchPlaybook {
  return name === 'macroScan' || name === 'industryDeepDive' || name === 'localMarketHunt';
}

function coversIndustry(job: Job, id: string): boolean {
  return job.macroIndustryIds?.has(id) ?? (job.industry?.id === id);
}

const researchName = (name: string | null) => name?.trim().toLowerCase() ?? '';

const stableId = (table: string, value: string) => `${table}-${createHash('sha256').update(value.toLowerCase().trim()).digest('hex').slice(0, 24)}`;
const lookup = (db: Database, table: string, field: string, name: string | null): string | null => {
  if (!name) return null;
  const matches = db.query(`SELECT id FROM "${table}" WHERE lower(trim("${field}"))=lower(trim(?)) LIMIT 2`).all(name) as { id: string }[];
  // Names are not unique identifiers. Never attach relationships or evidence to an arbitrary match.
  return matches.length === 1 ? matches[0]!.id : null;
};

function persistExcerpt(workspaceDir: string, url: string, excerpt: string | null | undefined): string | null {
  const cleaned = excerpt?.trim();
  if (!cleaned) return null;
  const dir = join(workspaceDir, 'excerpts');
  mkdirSync(dir, { recursive: true });
  const hash = createHash('sha256').update(`${url}\n${cleaned}`).digest('hex');
  const relative = `excerpts/${hash}.txt`;
  writeFileSync(join(workspaceDir, relative), `Source: ${url}\nCaptured: ${new Date().toISOString()}\n\n${cleaned}\n`);
  return relative;
}

function findCompany(db: Database, name: string, website: string | null, city: string | null, state: string | null): string | null {
  const domain = normalizedDomain(website);
  if (domain) {
    const match = db.query('SELECT id FROM companies WHERE normalized_domain=? LIMIT 1').get(domain) as { id: string } | null;
    if (match) return match.id;
  }
  // Name alone is not enough to identify a firm. A domain mismatch is also not a match.
  if (!city || !state) return null;
  const matches = db
    .query(`SELECT id, normalized_domain FROM companies WHERE lower(name)=lower(?) AND lower(city)=lower(?) AND lower(state)=lower(?) LIMIT 2`)
    .all(name, city, state) as { id: string; normalized_domain: string | null }[];
  return matches.length === 1 && (!domain || !matches[0]!.normalized_domain || matches[0]!.normalized_domain === domain) ? matches[0]!.id : null;
}

function findPerson(db: Database, name: string, companyId: string | null, profileUrl: string | null): string | null {
  if (profileUrl) {
    const matches = db.query('SELECT id FROM people WHERE public_profile_url=? LIMIT 2').all(profileUrl) as { id: string }[];
    if (matches.length === 1) return matches[0]!.id;
  }
  const matches = db.query('SELECT id FROM people WHERE lower(full_name)=lower(?) AND company_id IS ? LIMIT 2').all(name, companyId) as { id: string }[];
  return matches.length === 1 ? matches[0]!.id : null;
}

function writeOnboarding(db: Database, workspaceDir: string, result: Onboarding, input: unknown, runId: string): number {
  const supplied = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  const profile: Record<string, unknown> = {
    tier1_label: 'Immediate Metro',
    tier1_radius_minutes: 45,
    tier2_label: 'Greater Region',
    tier2_radius_minutes: 90,
    tier3_label: 'Driveable Region',
    tier3_radius_minutes: 240,
    max_concurrent_projects: 2,
    target_first_revenue_days: 60,
    ...result.profile,
    id: 'default',
    is_initialized: 1,
    run_id: runId,
  };
  for (const field of [
    'name',
    'geography_mode',
    'target_states',
    'target_cities',
    'home_city',
    'home_state',
    'origin_zip',
    'min_engagement_usd',
    'target_engagement_usd',
    'target_buyer_employee_min',
    'target_buyer_employee_max',
    'allow_cold_outreach',
    'spendable_bd_budget_usd',
  ]) {
    if (supplied[field] !== undefined) profile[field] = supplied[field];
  }
  upsertRecord(db, 'operator_profile', profile, 'operator');
  for (const item of result.capabilities) upsertRecord(db, 'operator_capabilities', { ...item, id: stableId('capability', item.name), run_id: runId }, 'operator');
  for (const item of result.offerings) upsertRecord(db, 'commercial_offerings', { ...item, id: stableId('offering', item.name), run_id: runId }, 'operator');
  for (const item of result.local_orgs) upsertRecord(db, 'networking_orgs', { ...item, run_id: runId });
  for (const item of result.sources) {
    const excerptPath = persistExcerpt(workspaceDir, item.url, item.excerpt);
    upsertRecord(db, 'sources', { ...item, id: stableId('source', item.url), ...(excerptPath ? { excerpt_path: excerptPath } : {}), retrieved_at: new Date().toISOString(), run_id: runId });
  }
  return 1 + result.capabilities.length + result.offerings.length + result.local_orgs.length + result.sources.length;
}

type ActiveGeographyScope = {
  mode: GeographyMode;
  targetStates: Set<string>;
  targetCities: string[];
};

function parseProfileStrings(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((v): v is string => typeof v === 'string').map(v => v.trim()).filter(Boolean);
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string').map(v => v.trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function readActiveGeography(db: Database): ActiveGeographyScope {
  const row = db
    .query("SELECT geography_mode, target_states_json, target_cities_json FROM operator_profile WHERE id='default'")
    .get() as { geography_mode: string | null; target_states_json: string | null; target_cities_json: string | null } | null;
  const rawMode = row?.geography_mode?.trim();
  const mode: GeographyMode = rawMode === 'cities' || rawMode === 'states' || rawMode === 'us_national' ? rawMode : 'local_tiers';
  return {
    mode,
    targetStates: new Set(parseProfileStrings(row?.target_states_json).map(s => s.toUpperCase())),
    targetCities: parseProfileStrings(row?.target_cities_json),
  };
}

function matchesTargetCities(
  company: { city: string | null; state: string | null; geographic_tier: number | null },
  targetCities: string[],
): boolean {
  if ([1, 2, 3].includes(company.geographic_tier ?? 0)) return true;
  if (!targetCities.length || !company.city?.trim()) return true;
  const compCity = company.city.trim().toLowerCase();
  const compState = company.state?.trim().toLowerCase() ?? '';
  const compFull = compState ? `${compCity}, ${compState}` : compCity;
  // A target city stands for its metro: a suburb in the same state must not fail the whole hunt.
  const targetStates = targetCities.map(raw => raw.match(/,\s*([a-z]{2})\s*$/i)?.[1]?.toLowerCase()).filter(Boolean);
  if (compState && targetStates.includes(compState)) return true;
  return targetCities.some(raw => {
    const targetFull = raw.trim().toLowerCase();
    const targetCity = raw.split(',')[0]!.trim().toLowerCase();
    if (!targetFull) return false;
    return (
      compFull.includes(targetFull) ||
      targetFull.includes(compFull) ||
      (targetCity.length > 0 && (compCity.includes(targetCity) || targetCity.includes(compCity)))
    );
  });
}

function validateCompanyGeography(
  company: { name: string; city: string | null; state: string | null; geographic_tier: number | null },
  scope: ActiveGeographyScope,
): string | null {
  const tier = company.geographic_tier;
  if (scope.mode === 'local_tiers') {
    return [1, 2, 3].includes(tier ?? 0) ? null : 'The local hunt returned a company outside the selected industry or region.';
  }
  if (tier != null && ![1, 2, 3, 4].includes(tier)) {
    return 'The hunt returned a company with an invalid geographic tier.';
  }
  if (scope.mode === 'cities') {
    return matchesTargetCities(company, scope.targetCities)
      ? null
      : `The hunt returned ${company.name} outside the configured target cities.`;
  }
  if (scope.mode === 'states') {
    const state = company.state?.trim().toUpperCase();
    if (scope.targetStates.size > 0 && state && !scope.targetStates.has(state)) {
      return `The hunt returned ${company.name} (${state}) outside the selected target states (${[...scope.targetStates].join(', ')}).`;
    }
    return null;
  }
  return null;
}

function validateScopedResearch(result: Research, target: IndustryTarget, playbook: PlaybookName, scope: ActiveGeographyScope) {
  const matchesTarget = (name: string | null) => researchName(name) === researchName(target.name);
  if (result.industries.some(item => !matchesTarget(item.name)) ||
      result.value_chain_nodes.some(item => !matchesTarget(item.industry_name)) ||
      result.buyer_segments.some(item => !matchesTarget(item.industry_name))) {
    throw new Error('Research returned results for a different industry.');
  }
  if (playbook === 'industryDeepDive' && (!result.industries.length || !result.value_chain_nodes.length)) {
    throw new Error('The deep dive did not return an industry summary and value chain map.');
  }
  if (playbook === 'localMarketHunt') {
    for (const company of result.companies) {
      if (!matchesTarget(company.industry_name)) {
        throw new Error('The local hunt returned a company outside the selected industry or region.');
      }
      const geoError = validateCompanyGeography(company, scope);
      if (geoError) throw new Error(geoError);
    }
    const companyNames = new Set(result.companies.map(company => researchName(company.name)));
    if (companyNames.has('') || companyNames.size !== result.companies.length ||
        result.opportunities.some(opportunity => !companyNames.has(researchName(opportunity.company_name)))) {
      throw new Error('The local hunt could not link each opportunity to a distinct returned company.');
    }
  }
}

function writeResearch(
  db: Database, workspaceDir: string, result: Research, runId: string, name: PlaybookName,
  note: FieldNote | null = null, target?: IndustryTarget,
): number {
  let count = 0;
  const rawNote = name === 'noteCaptureEnrich'
    ? (db.query('SELECT raw_notes FROM meetings WHERE id=?').get(runId) as { raw_notes: string } | null)?.raw_notes ?? ''
    : '';
  const assertedCompanies = new Set<string>();
  const put = (table: string, row: Record<string, unknown>) => {
    count++;
    return upsertRecord(db, table, { ...row, run_id: runId }, 'agent');
  };
  const aliases = industryAliases(readPack<Record<string, unknown>[] | null>(workspaceDir, 'industries.json', null) ?? []);
  const resolveIndustry = (industryName: string | null) => target && researchName(industryName) === researchName(target.name)
    ? target.id
    : (findIndustry(db, industryName, aliases)?.id as string | undefined) ?? null;
  const lookupInIndustry = (table: 'buyer_segments' | 'value_chain_nodes', field: 'name' | 'role_name', value: string | null, industryId: string | null) => {
    if (!value) return null;
    if (!industryId) return lookup(db, table, field, value);
    const matches = db.query(`SELECT id FROM "${table}" WHERE industry_id=? AND lower(trim("${field}"))=lower(trim(?)) LIMIT 2`)
      .all(industryId, value) as { id: string }[];
    return matches.length === 1 ? matches[0]!.id : null;
  };
  const companyIndustry = (id: string | null) => id
    ? db.query('SELECT industry_id, buyer_segment_id FROM companies WHERE id=?').get(id) as { industry_id: string | null; buyer_segment_id: string | null } | null
    : null;
  const companyAliases = new Map<string, Set<string>>();
  const resolveCompany = (companyName: string | null): string | null => {
    if (!companyName) return null;
    const ids = companyAliases.get(companyName.trim().toLowerCase());
    return ids ? (ids.size === 1 ? [...ids][0]! : null) : lookup(db, 'companies', 'name', companyName);
  };
  const lockFirsthand = (table: string, id: string, data: Record<string, unknown>) => {
    const old = db.query(`SELECT operator_locked FROM ${table} WHERE id=?`).get(id) as { operator_locked: number } | null;
    if (!old || !old.operator_locked) {
      upsertRecord(db, table, { id, ...data }, 'operator');
      count++;
    }
  };

  for (const item of result.sources) {
    const excerptPath = persistExcerpt(workspaceDir, item.url, item.excerpt);
    put('sources', {
      ...item,
      id: stableId('source', item.url),
      ...(excerptPath ? { excerpt_path: excerptPath } : {}),
      retrieved_at: new Date().toISOString(),
    });
  }

  for (const item of result.industries) {
    const { name: industryName, ...research } = item;
    const existing = resolveIndustry(industryName);
    const slug = industrySlug(industryName);
    if (!existing && (name !== 'customMission' || !slug)) continue;
    put('industries', {
      ...research,
      ...(existing ? { id: existing } : { id: stableId('industry', industryName), slug, name: industryName }),
      research_depth: name === 'industryDeepDive' ? 'deep_dived' : 'scanned',
    });
  }

  for (const item of result.value_chain_nodes) {
    const industryId = resolveIndustry(item.industry_name);
    if (!industryId) continue;
    put('value_chain_nodes', {
      ...item,
      id: lookupInIndustry('value_chain_nodes', 'role_name', item.role_name, industryId) ?? stableId('node', `${industryId}:${item.role_name}`),
      industry_id: industryId,
    });
  }

  for (const item of result.buyer_segments) {
    const industryId = resolveIndustry(item.industry_name);
    if (!industryId) continue;
    put('buyer_segments', {
      ...item,
      id: lookupInIndustry('buyer_segments', 'name', item.name, industryId) ?? stableId('segment', `${industryId}:${item.name}`),
      industry_id: industryId,
      value_chain_node_id: lookupInIndustry('value_chain_nodes', 'role_name', item.value_chain_node_role, industryId),
      typical_buyer_titles_json: item.typical_buyer_titles,
    });
  }

  for (const item of result.companies) {
    const quoted = firsthandQuote(rawNote, item.operator_assertion);
    const asserted = quoted && mentions(quoted, item.name);
    const existing = findCompany(db, item.name, item.website, item.city, item.state)
      ?? (asserted && !item.website && !item.city && !item.state ? lookup(db, 'companies', 'name', item.name) : null);
    const identity = normalizedDomain(item.website) ?? `${item.name}:${item.city ?? ''}:${item.state ?? ''}`;
    const requestedId = existing ?? stableId('company', identity);
    const previous = companyIndustry(existing);
    const industryId = resolveIndustry(item.industry_name);
    const segmentId = lookupInIndustry('buyer_segments', 'name', item.buyer_segment_name, industryId ?? previous?.industry_id ?? null);
    const segment = segmentId ? db.query('SELECT industry_id FROM buyer_segments WHERE id=?').get(segmentId) as { industry_id: string | null } : null;
    // Domain deduplication can return a different ID than the one requested.
    const id = put('companies', {
      ...item,
      id: requestedId,
      industry_id: previous?.buyer_segment_id && !segmentId ? null : industryId ?? segment?.industry_id,
      buyer_segment_id: segmentId,
    });
    if (target && name === 'localMarketHunt') {
      const stored = db.query(`
        SELECT c.name, c.city, c.state, c.geographic_tier, coalesce(c.industry_id, s.industry_id) AS resolved_industry_id
        FROM companies c
        LEFT JOIN buyer_segments s ON s.id=c.buyer_segment_id
        WHERE c.id=?
      `).get(id) as { name: string; city: string | null; state: string | null; geographic_tier: number | null; resolved_industry_id: string | null } | null;
      if (!stored || stored.resolved_industry_id !== target.id || validateCompanyGeography(stored, readActiveGeography(db)) !== null) {
        throw new Error(`The local hunt could not link ${item.name} to the selected industry and region.`);
      }
    }
    const key = item.name.trim().toLowerCase();
    const aliases = companyAliases.get(key) ?? new Set<string>();
    aliases.add(id);
    companyAliases.set(key, aliases);
    if (asserted) {
      assertedCompanies.add(id);
      lockFirsthand('companies', id, { name: item.name, operator_notes: quoted });
    }
  }

  const sourceExcerpts = new Map(result.sources.map(source => [source.url, source.excerpt]));
  for (const item of result.people) {
    const companyId = resolveCompany(item.company_name);
    const id = findPerson(db, item.full_name, companyId, item.public_profile_url) ?? stableId('person', `${item.full_name}:${companyId ?? ''}:${item.public_profile_url ?? ''}`);
    const quoted = firsthandQuote(rawNote, item.operator_assertion);
    const excerpt = item.source_url ? sourceExcerpts.get(item.source_url) : null;
    const verifiedAt = excerpt && mentions(excerpt, item.full_name) && (!item.role_title || mentionsRole(excerpt, item.role_title)) ? new Date().toISOString() : null;
    const canonicalId = put('people', { ...item, id, company_id: companyId, verified_at: verifiedAt });
    if (quoted && mentions(quoted, item.full_name)) lockFirsthand('people', canonicalId, { full_name: item.full_name, private_notes: quoted, is_private_contact: 1 });
  }

  for (const item of result.opportunities) {
    const id = stableId('opportunity', `${item.company_name ?? ''}:${item.title}`);
    const companyId = resolveCompany(item.company_name);
    const personId = item.primary_person_name ? findPerson(db, item.primary_person_name, companyId, null) ?? lookup(db, 'people', 'full_name', item.primary_person_name) : null;
    const offeringId = lookup(db, 'commercial_offerings', 'name', item.offering_name);
    put('opportunities', {
      ...item,
      id,
      company_id: companyId,
      buyer_segment_id: lookupInIndustry('buyer_segments', 'name', item.buyer_segment_name, companyIndustry(companyId)?.industry_id ?? null),
      primary_person_id: personId,
      offering_id: offeringId,
      validation_level: 'hypothesis',
      stage: 'target_identified',
    });
  }

  // An organization may be stored under the name already on record rather than the name research used.
  const researchedOrgs = new Map<string, string>();
  for (const item of result.networking_orgs) researchedOrgs.set(item.name.trim().toLowerCase(), put('networking_orgs', item));

  const eventAliases = new Map<string, Set<string>>();
  for (const item of result.events) {
    if (!Number.isFinite(Date.parse(item.start_at))) throw new Error(`Invalid event date: ${item.start_at}`);
    const eventId = put('events', {
      ...item,
      org_id: (item.org_name ? researchedOrgs.get(item.org_name.trim().toLowerCase()) : undefined) ?? organizationForEvent(db, item.org_name, item),
      industry_id: resolveIndustry(item.industry_name),
      related_company_ids: item.related_company_names.map(resolveCompany).filter((id): id is string => id !== null),
      confirmed_speakers_sponsors: item.confirmed_speakers_sponsors,
      start_at: new Date(item.start_at).toISOString(),
      end_at: item.end_at && Number.isFinite(Date.parse(item.end_at)) ? new Date(item.end_at).toISOString() : null,
      verified_at: item.source_url ? new Date().toISOString() : null,
      attendance_status: 'suggested',
    });
    const title = item.title.trim().toLowerCase();
    const ids = eventAliases.get(title) ?? new Set<string>();
    ids.add(eventId);
    eventAliases.set(title, ids);
  }

  const tableByType: Record<string, [string, string]> = {
    industry: ['industries', 'name'],
    value_chain_node: ['value_chain_nodes', 'role_name'],
    buyer_segment: ['buyer_segments', 'name'],
    company: ['companies', 'name'],
    person: ['people', 'full_name'],
    opportunity: ['opportunities', 'title'],
    event: ['events', 'title'],
  };

  for (const item of result.claims) {
    const claimId = stableId('claim', `${item.statement}:${item.source_url ?? ''}`);
    const sourceId = item.source_url ? lookup(db, 'sources', 'url', item.source_url) : null;
    const claimType =
      ['customer_confirmed', 'commercial_outcome'].includes(item.claim_type) || (!sourceId && ['observed_fact', 'company_disclosure'].includes(item.claim_type))
        ? 'hypothesis'
        : item.claim_type;
    const confidence = sourceId ? item.confidence ?? 'medium' : 'low';
    put('claims', {
      ...item,
      id: claimId,
      source_id: sourceId,
      claim_type: claimType,
      geography: item.geography ?? 'US',
      run_id: runId,
      confidence,
      status: 'current',
    });
    const [table, field] = tableByType[item.subject_type]!;
    const eventIds = item.subject_type === 'event' ? eventAliases.get(item.subject_name.trim().toLowerCase()) : null;
    const subjectId = item.subject_type === 'company' ? resolveCompany(item.subject_name)
      : item.subject_type === 'industry' ? resolveIndustry(item.subject_name)
      : eventIds?.size === 1 ? [...eventIds][0]
      : lookup(db, table, field, item.subject_name);
    if (subjectId) {
      put('evidence_links', {
        id: stableId('evidence', `${claimId}:${item.subject_type}:${subjectId}`),
        claim_id: claimId,
        subject_type: item.subject_type,
        subject_id: subjectId,
        polarity: item.polarity,
        ...(item.assessment_dimensions.length ? { assessment_dimensions: [...new Set(item.assessment_dimensions)].sort() } : {}),
      });
    }
  }

  for (const item of result.assessments) {
    const type = item.subject_type;
    const [table, field] = type === 'company_handshake' ? ['companies', 'name'] : type === 'industry' ? ['industries', 'name'] : ['buyer_segments', 'name'];
    const subjectId = type === 'company_handshake' ? resolveCompany(item.subject_name)
      : type === 'industry' ? resolveIndustry(item.subject_name)
      : lookup(db, table!, field!, item.subject_name);
    if (!subjectId) continue;
    const old = db.query(`
      SELECT id, is_manual_override, dimensions_json FROM assessments WHERE subject_type=? AND subject_id=?
      ORDER BY is_manual_override DESC, evaluated_at DESC, id DESC LIMIT 1
    `).get(type, subjectId) as { id: string; is_manual_override: number; dimensions_json: string | null } | null;
    if (old?.is_manual_override) continue;
    const model = type === 'industry' ? 'industry_macro' : type;
    let previous: Dimensions = {};
    try { previous = JSON.parse(old?.dimensions_json ?? '{}') ?? {}; } catch { /* legacy malformed ratings */ }
    const ratings = item as unknown as Dimensions;
    const dimensions = Object.fromEntries(Object.keys(defaultWeights[model]).map(key => [key, ratings[key] ?? previous[key] ?? null]));
    put('assessments', {
      id: old?.id ?? stableId('assessment', `${type}:${subjectId}`),
      subject_type: type,
      subject_id: subjectId,
      assessment_kind: model,
      dimensions_json: dimensions,
      primary_reasons_json: item.primary_reasons,
      counter_evidence_json: item.counter_evidence,
      what_to_verify_next: item.what_to_verify_next,
      evaluated_at: new Date().toISOString(),
    });
  }
  if (rawNote) count += enrichFieldNote(db, runId, rawNote, note, resolveCompany, assertedCompanies);
  return count;
}

export function createRunner(db: Database, workspaceDir: string) {
  const listeners = new Set<(event: RunEvent) => void>();
  const queue: Job[] = [];
  const jobs = new Map<string, Job>();
  const promises = new Map<string, Promise<void>>();
  const resolvers = new Map<string, () => void>();
  let active = 0;

  const emit = (event: RunEvent) => {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        /* one disconnected listener must not fail a job */
      }
    }
  };
  const update = (id: string, fields: Record<string, unknown>) => {
    upsertRecord(db, 'agent_runs', { id, ...fields });
    const job = jobs.get(id);
    if (job && typeof fields.status === 'string') {
      job.status = fields.status === 'queued' || fields.status === 'running' ? fields.status : undefined;
    }
  };
  const pump = () => {
    while (active < 2 && queue.length) {
      const job = queue.shift()!;
      active++;
      void work(job).finally(() => {
        active--;
        jobs.delete(job.id);
        resolvers.get(job.id)?.();
        resolvers.delete(job.id);
        pump();
      });
    }
  };

  async function autoSync(job: Job) {
    const profile = db.query("SELECT auto_git_sync FROM operator_profile WHERE id='default'").get() as { auto_git_sync: number } | null;
    if (!profile?.auto_git_sync) return;
    try {
      if (!gitWorkspaceStatus(workspaceDir).isGitRepo) return;
      await gitSync(workspaceDir, `completed ${job.name}`, true);
    } catch (error) {
      const message = `Automatic Git sync failed: ${String(error)}`;
      const row = db.query('SELECT result_summary FROM agent_runs WHERE id=?').get(job.id) as { result_summary: string | null };
      update(job.id, { result_summary: [row.result_summary, message].filter(Boolean).join(' ') });
      exportWorkspaceState(db, workspaceDir);
      emit({ runId: job.id, type: 'warning', message });
    }
  }

  function selectMacroIndustries(industryId: string | null, naics: string | null): CensusIndustry[] {
    return db.query(`
      SELECT id, name, naics_codes_json FROM industries
      WHERE coalesce(operator_status,'active') != 'dismissed'
        AND (? IS NULL OR id = ?)
        AND (? IS NULL OR EXISTS (
          SELECT 1 FROM json_each(CASE WHEN json_valid(naics_codes_json) THEN naics_codes_json ELSE '[]' END)
          WHERE value=?
        ))
      ORDER BY CASE WHEN coalesce(research_depth,'seeded')='seeded' THEN 0 ELSE 1 END,
               CASE WHEN json_valid(naics_codes_json) AND json_array_length(naics_codes_json)>0 THEN 0 ELSE 1 END,
               updated_at, name
    `).all(industryId, industryId, naics, naics) as CensusIndustry[];
  }

  async function scanMacro(job: Job) {
    const input = job.input && typeof job.input === 'object' ? job.input as Record<string, unknown> : {};
    const industryId = job.industry?.id ?? null;
    const naics = input.naics == null ? null : String(input.naics);
    const industries = selectMacroIndustries(industryId, naics)
      .filter(industry => job.macroIndustryIds?.has(industry.id));
    job.macroIndustryIds = new Set(industries.map(industry => industry.id));
    if (!industries.length) throw new Error('No active industries match this scan.');
    const warnings: string[] = [];
    const warn = (message: string) => {
      warnings.push(message);
      emit({ runId: job.id, type: 'warning', message });
    };
    const profile = db
      .query("SELECT geography_mode, cbsa_code, target_states_json, target_cities_json FROM operator_profile WHERE id='default'")
      .get() as { geography_mode: string | null; cbsa_code: string | null; target_states_json: string | null; target_cities_json: string | null } | null;
    const rawMode = profile?.geography_mode?.trim();
    const mode: GeographyMode = rawMode === 'cities' || rawMode === 'states' || rawMode === 'us_national' ? rawMode : 'local_tiers';
    let census: Awaited<ReturnType<typeof collectCensusForIndustries>>['results'] = [];
    let written = 0;
    let tokens: number | null = null;
    let completed = 0;
    const failures: string[] = [];
    const batchSize = 4;
    const batchCount = Math.ceil(industries.length / batchSize);
    const checkpoint = () => {
      const summary = [`Macro scan saved ${completed} of ${batchCount} research batches.`, ...warnings, ...failures].join(' ');
      recomputeAssessments(db);
      update(job.id, { records_written: written, tokens_used: tokens, result_summary: summary });
      exportWorkspaceState(db, workspaceDir);
      emit({ runId: job.id, type: 'research-checkpoint' });
    };
    if (mode === 'local_tiers') {
      if (profile?.cbsa_code) {
        try {
          const result = await collectCensusForIndustries(profile.cbsa_code, industries, job.abort.signal);
          census = result.results;
          if (result.warnings.length) warn(`Census CBP incomplete (${result.warnings.length} codes): ${result.warnings[0]}`);
          else if (!census.some(item => item.comparison.metro.establishments != null)) warn('Census CBP returned no local establishment counts for the selected industries.');
        } catch (error) {
          if (job.abort.signal.aborted) throw error;
          warn(`Census CBP unavailable: ${error instanceof Error ? error.message : 'Request failed.'}`);
        }
      } else {
        warn('Census CBP unavailable. Configure a CBSA code in the workspace profile.');
      }
    } else {
      const states = parseProfileStrings(profile?.target_states_json);
      const cities = parseProfileStrings(profile?.target_cities_json);
      try {
        const result = await collectCensusForIndustries({ mode, cbsa: profile?.cbsa_code, states, cities }, industries, job.abort.signal);
        census = result.results;
        if (result.warnings.length) warn(`Census CBP incomplete (${result.warnings.length} codes): ${result.warnings[0]}`);
        else if (
          census.every(item => item.comparison.cbsa === 'US')
            ? !census.some(item => item.comparison.national.establishments != null)
            : !census.some(item => item.comparison.metro.establishments != null)
        ) {
          warn('Census CBP returned no establishment counts for the selected industries.');
        }
      } catch (error) {
        if (job.abort.signal.aborted) throw error;
        warn(`Census CBP unavailable: ${error instanceof Error ? error.message : 'Request failed.'}`);
      }
    }
    written = db.transaction(() => census.reduce((total, item) => total + persistCensusComparison(db, item.comparison, item.industryId, job.id), 0))();
    checkpoint();

    const schema = z.toJSONSchema(macroScanSchema);
    const batches = Array.from({ length: batchCount }, (_, i) => ({
      batch: i + 1,
      names: industries.slice(i * batchSize, (i + 1) * batchSize).map(industry => industry.name),
    }));
    let cursor = 0;
    const runNextBatch = async (): Promise<void> => {
      while (cursor < batches.length) {
        if (job.abort.signal.aborted) throw new Error('Cancelled');
        const { batch, names } = batches[cursor++]!;
        const scoped = new Set(names.map(name => name.toLowerCase()));
        const inBatch = (name: string) => scoped.has(name.trim().toLowerCase());
        update(job.id, { prompt_summary: `Macro scan batch ${batch} of ${batchCount} (${completed}/${batchCount} saved)` });
        try {
          const promptContext = buildPromptContext(db, undefined, { includeThesis: false, macroIndustryNames: names });
          const result = await executeClaudeWithMeta({
            workspaceDir,
            runId: `${job.id}-batch-${batch}`,
            prompt: buildPlaybookPrompt('macroScan', promptContext, {
              ...input,
              macro_industries: names,
              census_representative_naics: census.filter(item => inBatch(item.industryName)),
            }),
            schema,
            reasoningEffort: 'medium',
            timeoutMs: 420_000,
            signal: job.abort.signal,
            onEvent: event => emit({ runId: job.id, type: 'progress', event }),
          });
          if (job.abort.signal.aborted) throw new Error('Cancelled');
          if (result.tokensUsed != null) tokens = (tokens ?? 0) + result.tokensUsed;
          const parsed = macroScanSchema.parse(result.output);
          const claims = parsed.claims.filter(item => item.subject_type === 'industry' && inBatch(item.subject_name));
          const urls = new Set(claims.map(item => item.source_url));
          const normalizedAssessments = parsed.assessments
            .filter(item => inBatch(item.subject_name))
            .map(item => ({
              ...item,
              buyer_financial_health: null,
              urgent_funded_problems: null,
              decision_maker_access: null,
              economic_growth: null,
              operator_skill_advantage: null,
              local_geo_meeting_practicality: null,
              relationship_or_event_path: null,
              buyer_capacity_and_urgency: null,
              operator_credibility_fit: null,
            }));
          written += db.transaction(() => writeResearch(db, workspaceDir, {
            ...parsed,
            sources: parsed.sources.filter(item => urls.has(item.url)),
            industries: parsed.industries.filter(item => inBatch(item.name)),
            claims,
            assessments: normalizedAssessments,
            companies: [], people: [], opportunities: [], events: [], networking_orgs: [], buyer_segments: [], value_chain_nodes: [],
          }, job.id, 'macroScan'))();
          const returned = new Set(parsed.industries.map(item => item.name.trim().toLowerCase()));
          const missing = names.filter(name => !returned.has(name.toLowerCase()));
          if (missing.length) failures.push(`Batch ${batch} omitted ${missing.join(', ')}.`);
          else completed++;
        } catch (error) {
          if (job.abort.signal.aborted) throw error;
          failures.push(`Batch ${batch} (${names.join(', ')}): ${error instanceof Error ? error.message : 'Research failed.'}`);
        }
        checkpoint();
      }
    };
    await Promise.all(Array.from({ length: Math.min(2, batches.length) }, () => runNextBatch()));

    const failed = failures.length > 0;
    const error = failed ? `${failures.length} macro scan batch(es) failed. Saved results are available in Macro Radar.` : null;
    update(job.id, { status: failed ? 'failed' : 'completed', completed_at: new Date().toISOString(), error_message: error });
    exportWorkspaceState(db, workspaceDir);
    if (!failed) await autoSync(job);
    emit({ runId: job.id, type: failed ? 'failed' : 'completed', recordsWritten: written, error });
  }

  async function work(job: Job) {
    let committed = false;
    try {
      if (job.abort.signal.aborted) throw new Error('Cancelled');
      update(job.id, { status: 'running', started_at: new Date().toISOString() });
      emit({ runId: job.id, type: 'running' });
      if (job.name === 'macroScan') {
        await scanMacro(job);
        return;
      }
      const input = job.input;
      const schema = schemaForPlaybook(job.name);
      const copilotInput = job.name === 'copilot' && input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
      const threadKey = String(copilotInput.thread_key ?? 'default');
      const focus: PromptFocus | undefined = job.industry
        ? { subject_type: 'industry', subject_id: job.industry.id }
        : (copilotInput.subject_type === 'company' || copilotInput.subject_type === 'industry') && typeof copilotInput.subject_id === 'string'
          ? { subject_type: copilotInput.subject_type, subject_id: copilotInput.subject_id }
          : undefined;
      const previous =
        job.name === 'copilot'
          ? (db
              .query('SELECT codex_thread_id FROM copilot_messages WHERE thread_key=? AND codex_thread_id IS NOT NULL ORDER BY created_at DESC LIMIT 1')
              .get(threadKey) as { codex_thread_id: string } | null)
          : null;
      let codexThreadId = previous?.codex_thread_id ?? null;
      const referencedJson = focus ? JSON.stringify([focus]) : null;
      if (job.name === 'copilot') {
        upsertRecord(
          db,
          'copilot_messages',
          {
            thread_key: threadKey,
            codex_thread_id: codexThreadId,
            role: 'user',
            content_md: String(copilotInput.text ?? copilotInput.question ?? ''),
            referenced_subjects_json: referencedJson,
            created_at: new Date().toISOString(),
          },
          'operator',
        );
      }

      const { output, tokensUsed } = await executeClaudeWithMeta({
        workspaceDir,
        runId: job.id,
        prompt: buildPlaybookPrompt(job.name, buildPromptContext(db, focus, { includeBuyerPriorities: job.name === 'localMarketHunt' && !job.industry }), input),
        schema: z.toJSONSchema(schema),
        reasoningEffort: reasoningEffortForPlaybook(job.name),
        timeoutMs: timeoutMsForPlaybook(job.name),
        signal: job.abort.signal,
        persistSession: job.name === 'copilot',
        resumeSessionId: codexThreadId ?? undefined,
        onEvent: event => {
          if (event && typeof event === 'object' && 'type' in event) {
            const ev = event as Record<string, unknown>;
            if (ev.type === 'system' && ev.subtype === 'init' && typeof ev.session_id === 'string') codexThreadId = ev.session_id;
            const message = ev.type === 'assistant' && ev.message && typeof ev.message === 'object' ? (ev.message as Record<string, unknown>) : null;
            for (const block of Array.isArray(message?.content) ? (message.content as Record<string, unknown>[]) : []) {
              const step = block.type === 'tool_use' && block.name === 'WebSearch' ? 'Searching live sources'
                : block.type === 'tool_use' && block.name === 'WebFetch' ? 'Reading live sources'
                : block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking.trim() ? block.thinking.trim().slice(0, 140)
                : block.type === 'text' && typeof block.text === 'string' && block.text.trim() ? block.text.trim().slice(0, 140)
                : null;
              if (step) update(job.id, { prompt_summary: step });
            }
          }
          emit({ runId: job.id, type: 'progress', event });
        },
      });
      if (job.abort.signal.aborted) throw new Error('Cancelled');
      const parsed = schema.parse(output);
      const written = db.transaction(() => {
        if (job.name === 'onboardingBootstrap') return writeOnboarding(db, workspaceDir, onboardingSchema.parse(parsed), job.input, job.id);
        if (job.name === 'copilot') {
          const result = copilotSchema.parse(parsed);
          upsertRecord(db, 'copilot_messages', {
            thread_key: threadKey,
            codex_thread_id: codexThreadId,
            role: 'assistant',
            content_md: result.answer,
            referenced_subjects_json: referencedJson,
            created_at: new Date().toISOString(),
          });
          return 1;
        }
        const note = job.name === 'noteCaptureEnrich' ? noteResearchSchema.parse(parsed) : null;
        const research = note ?? researchSchema.parse(parsed);
        if (job.industry) validateScopedResearch(research, job.industry, job.name, readActiveGeography(db));
        return writeResearch(db, workspaceDir, research, job.id, job.name, note?.field_note, job.industry);
      })();
      committed = true;
      if (job.name === 'onboardingBootstrap') writePack(workspaceDir, 'local_orgs.json', onboardingSchema.parse(parsed).local_orgs);
      recomputeAssessments(db);
      update(job.id, {
        status: 'completed',
        completed_at: new Date().toISOString(),
        tokens_used: tokensUsed,
        records_written: written,
        result_summary: parsed.summary,
        codex_thread_id: codexThreadId,
      });
      exportWorkspaceState(db, workspaceDir);
      await autoSync(job);
      emit({ runId: job.id, type: 'completed', recordsWritten: written });
    } catch (error) {
      const cancelled = job.abort.signal.aborted;
      const message = committed
        ? `Results were saved in the local database, but finalization or workspace export failed: ${String(error)}`
        : cancelled ? 'Run cancelled. Any saved batches are still available.' : String(error);
      try {
        update(job.id, { status: cancelled ? 'cancelled' : 'failed', completed_at: new Date().toISOString(), error_message: message });
      } catch {
        /* still deliver a terminal event */
      }
      try {
        exportWorkspaceState(db, workspaceDir);
      } catch {
        /* keep the original error; a conflicting pack must not suppress the terminal event */
      }
      emit({ runId: job.id, type: cancelled ? 'cancelled' : 'failed', error: message });
    }
  }

  return {
    trigger(name: string, input: unknown = {}): string {
      if (!playbookNames.includes(name as PlaybookName)) throw new Error(`Unknown playbook: ${name}`);
      const playbook = name as PlaybookName;
      if (playbook === 'onboardingBootstrap') {
        const current = db.query("SELECT is_initialized FROM operator_profile WHERE id='default'").get() as { is_initialized: number } | null;
        if (current?.is_initialized || [...jobs.values()].some(job => job.name === 'onboardingBootstrap')) {
          throw new Error('Workspace onboarding is already complete or in progress');
        }
      }
      const id = crypto.randomUUID();
      let industry: IndustryTarget | undefined;
      let macroIndustryIds: Set<string> | undefined;
      if (isIndustryResearch(playbook)) {
        const details = input && typeof input === 'object' ? input as Record<string, unknown> : {};
        const target = industryTargetSchema.parse(details);
        if (target.industry_id || target.industry) {
          const row = target.industry_id
            ? db.query('SELECT * FROM industries WHERE id=?').get(target.industry_id) as Record<string, unknown> | null
            : findIndustry(db, target.industry ?? null, industryAliases(readPack<Record<string, unknown>[] | null>(workspaceDir, 'industries.json', null) ?? []));
          if (!row || row.operator_status === 'dismissed') throw new Error('Choose an active industry for this research.');
          industry = { id: String(row.id), name: String(row.name) };
          if (playbook === 'industryDeepDive' && !industryResearchScanned(row.research_depth)) {
            throw new Error('Scan this industry before starting a deep dive.');
          }
          if (playbook === 'localMarketHunt' && (row.research_depth !== 'deep_dived' ||
              !db.query('SELECT 1 FROM value_chain_nodes WHERE industry_id=? LIMIT 1').get(industry.id))) {
            throw new Error('Complete the deep dive and value chain map before hunting local buyers.');
          }
          input = { ...details, industry_id: industry.id, industry: industry.name };
        } else if (playbook === 'industryDeepDive') {
          throw new Error('Choose an active industry for this research.');
        }

        if (playbook === 'macroScan') {
          const naics = details.naics == null ? null : String(details.naics);
          macroIndustryIds = new Set(selectMacroIndustries(industry?.id ?? null, naics).map(row => row.id));
        }
        const industryIds = macroIndustryIds ? [...macroIndustryIds] : industry ? [industry.id] : [];
        if ([...jobs.values()].some(job => job.name === playbook && job.status && industryIds.some(targetId => coversIndustry(job, targetId)))) {
          throw new Error('This research is already queued or running for this industry.');
        }
      }
      const note = playbook === 'noteCaptureEnrich' ? z.object({ text: z.string().trim().min(1) }).parse(input) : null;
      const occurredAt = new Date();
      if (note) {
        const profile = db.query("SELECT home_time_zone FROM operator_profile WHERE id='default'").get() as { home_time_zone: string | null } | null;
        input = { ...note, capture_date: workspaceDate(occurredAt.toISOString(), profile?.home_time_zone) };
      }
      const job: Job = { id, name: playbook, input, abort: new AbortController(), status: 'queued', industry, macroIndustryIds };
      db.transaction(() => {
        update(id, { playbook: name, status: 'queued', target_ref: industry?.id, user_input: JSON.stringify(input), prompt_summary: name });
        if (note) upsertRecord(db, 'meetings', { id, run_id: id, raw_notes: note.text, occurred_at: occurredAt.toISOString() }, 'operator');
      })();
      jobs.set(id, job);
      promises.set(id, new Promise<void>(resolve => resolvers.set(id, resolve)));
      queue.push(job);
      emit({ runId: id, type: 'queued' });
      if (note) {
        try { exportWorkspaceState(db, workspaceDir); }
        catch (error) { emit({ runId: id, type: 'warning', message: 'Note saved locally. Workspace export failed: ' + String(error) }); }
      }
      queueMicrotask(pump);
      return id;
    },
    industryResearchActivity(industryId: string): IndustryResearch['active'] {
      const activity: IndustryResearch['active'] = {};
      for (const job of jobs.values()) {
        if (job.status && isIndustryResearch(job.name) && coversIndustry(job, industryId)) {
          activity[job.name] = activity[job.name] === 'running' ? 'running' : job.status;
        }
      }
      return activity;
    },
    hasActive(): boolean {
      return jobs.size > 0;
    },
    cancel(id: string): boolean {
      const job = jobs.get(id);
      if (!job) return false;
      job.abort.abort();
      return true;
    },
    subscribe(listener: (event: RunEvent) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    wait(id: string): Promise<void> {
      return promises.get(id) ?? Promise.resolve();
    },
  };
}
