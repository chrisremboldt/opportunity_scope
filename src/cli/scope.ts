import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { agentHealth } from '../codex/adapter';
import { playbookNames, type PlaybookName } from '../codex/playbooks';
import { createRunner } from '../codex/runner';
import { bootstrapWorkspace } from '../db/bootstrap';
import { listFollowUps } from '../db/followups';
import { findIndustry, industryAliases, industrySlug, normalizedDomain } from '../db/identities';
import { industryResearchColumns, withIndustryResearch } from '../db/industryResearch';
import { upsertRecord, type Row } from '../db/upsert';
import { buildRouteContext } from '../server/routes/context';
import { recomputeAssessments } from '../shared/scoring';
import { capabilitySchema, offeringSchema, parseOperatorMutation } from '../shared/schemas';
import { loadPack, readPack, writePack } from '../workspace/packLoader';
import { reconcilePack, recordPackBaseline } from '../workspace/packReconcile';
import { resolveWorkspaceDir } from '../workspace/resolver';
import { exportWorkspaceState } from '../workspace/sync';

export interface ScopeCliOptions {
  workspaceDir?: string;
  stdinText?: string;
}

export interface ScopeCliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

const packPayloadSchema = z
  .object({
    profile: z.record(z.string(), z.unknown()).optional(),
    capabilities: z.array(z.record(z.string(), z.unknown())).optional(),
    offerings: z.array(z.record(z.string(), z.unknown())).optional(),
    industries: z.array(z.record(z.string(), z.unknown())).optional(),
    local_orgs: z.array(z.record(z.string(), z.unknown())).optional(),
    operator_thesis_md: z.string().optional(),
  })
  .strict();

const internalMetaFields = new Set([
  'id',
  'is_initialized',
  'operator_locked',
  'operator_locked_fields_json',
  'created_by',
  'created_at',
  'updated_at',
  'run_id',
]);

function stripInternal(record: Record<string, unknown>, extra: string[] = []): Record<string, unknown> {
  const skip = new Set([...internalMetaFields, ...extra]);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record)) {
    if (!skip.has(k)) out[k] = v;
  }
  return out;
}

function parseJsonStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : [];
  } catch {
    return [];
  }
}

export async function probeLocalServer(workspaceDir: string, explicitWorkspaceOverride = false): Promise<{ reachable: boolean; url: string }> {
  const port = Number(process.env.PORT || 4310);
  const url = `http://127.0.0.1:${port}`;
  if (explicitWorkspaceOverride && resolve(workspaceDir) !== resolveWorkspaceDir()) {
    return { reachable: false, url };
  }
  try {
    const response = await fetch(`${url}/api/runs/health`, { signal: AbortSignal.timeout(750) });
    return { reachable: response.ok, url };
  } catch {
    return { reachable: false, url };
  }
}

export async function getScopeStatus(workspaceDir: string, explicitWorkspaceOverride = false) {
  const { db } = bootstrapWorkspace(workspaceDir);
  try {
    const [health, server] = await Promise.all([
      agentHealth(),
      probeLocalServer(workspaceDir, explicitWorkspaceOverride),
    ]);
    const profile = (db.query("SELECT * FROM operator_profile WHERE id='default'").get() as Row | null) ?? null;
    const initialized = Boolean(profile?.is_initialized);
    const geographyMode = String(profile?.geography_mode || 'local_tiers');

    const totalIndustries = (
      db.query("SELECT count(*) AS n FROM industries WHERE coalesce(operator_status,'active') != 'dismissed'").get() as { n: number }
    ).n;
    const scannedIndustries = (
      db
        .query("SELECT count(*) AS n FROM industries WHERE coalesce(operator_status,'active') != 'dismissed' AND research_depth IN ('scanned','deep_dived')")
        .get() as { n: number }
    ).n;
    const deepDivedIndustries = (
      db
        .query("SELECT count(*) AS n FROM industries WHERE coalesce(operator_status,'active') != 'dismissed' AND research_depth = 'deep_dived'")
        .get() as { n: number }
    ).n;
    const industriesWithOpportunities = (
      db
        .query(`
          SELECT count(DISTINCT i.id) AS n
          FROM industries i
          JOIN companies c ON (
            c.industry_id = i.id OR c.buyer_segment_id IN (SELECT id FROM buyer_segments WHERE industry_id = i.id)
          )
          JOIN opportunities o ON o.company_id = c.id
          WHERE coalesce(i.operator_status,'active') != 'dismissed'
            AND coalesce(c.operator_status,'target') != 'dismissed'
            AND coalesce(o.stage,'target_identified') != 'rejected'
        `)
        .get() as { n: number }
    ).n;

    const totalPursuits = (
      db.query("SELECT count(*) AS n FROM companies WHERE coalesce(operator_status,'target') != 'dismissed'").get() as { n: number }
    ).n;
    const activePursuits = (
      db.query("SELECT count(*) AS n FROM companies WHERE operator_status IN ('pinned','active_pursuit')").get() as { n: number }
    ).n;
    const totalOpportunities = (
      db.query("SELECT count(*) AS n FROM opportunities WHERE coalesce(stage,'target_identified') != 'rejected'").get() as { n: number }
    ).n;

    const censusConfigured = Boolean(process.env.CENSUS_API_KEY?.trim());
    let recommendedNextStep: string;
    if (!initialized) {
      recommendedNextStep =
        'Configure your operator pack via `bun run scope apply-pack <file.json>` (or `scope_configure_pack` MCP tool) to initialize your profile, geography, capabilities, and offerings.';
    } else if (!health.ok || !health.hasAuth) {
      recommendedNextStep =
        health.provider === 'codex'
          ? 'Install and authenticate OpenAI Codex CLI (`codex login` or set `CODEX_API_KEY`), or set `SCOPE_AGENT_PROVIDER` to `claude` or `antigravity`.'
          : health.provider === 'antigravity'
            ? 'Install the Antigravity CLI (`agy`) and run `agy` once in a terminal to sign in, or set `SCOPE_AGENT_PROVIDER` to `claude` or `codex`.'
            : 'Install and authenticate Claude Code (`claude auth login` or set `ANTHROPIC_API_KEY`), or set `SCOPE_AGENT_PROVIDER` to `codex` or `antigravity`.';
    } else if (scannedIndustries === 0) {
      const censusHint =
        !censusConfigured && profile?.cbsa_code
          ? ' (Tip: set CENSUS_API_KEY in .env first so Step 1 includes Census County Business Patterns density.)'
          : '';
      recommendedNextStep = `Step 1 (Macro Scan): Run \`bun run scope scan\` to benchmark and rank target industries.${censusHint}`;
    } else if (deepDivedIndustries === 0) {
      const topScanned = db
        .query(`
          SELECT i.name FROM industries i
          LEFT JOIN assessments a ON a.id=(
            SELECT id FROM assessments WHERE subject_type='industry' AND subject_id=i.id
            ORDER BY is_manual_override DESC, evaluated_at DESC, id DESC LIMIT 1
          )
          WHERE coalesce(i.operator_status,'active') != 'dismissed' AND i.research_depth IN ('scanned','deep_dived')
          ORDER BY coalesce(a.score_0_to_100, 0) DESC, i.name LIMIT 1
        `)
        .get() as { name: string } | null;
      const targetHint = topScanned?.name ? `"${topScanned.name}"` : '<industry>';
      recommendedNextStep = `Step 2 (Industry Deep Dive): Run \`bun run scope deep-dive --industry ${targetHint}\` to map value chain profit pools and buyer segments.`;
    } else if (totalPursuits === 0) {
      const topDeep = db
        .query("SELECT name FROM industries WHERE coalesce(operator_status,'active') != 'dismissed' AND research_depth='deep_dived' ORDER BY updated_at DESC, name LIMIT 1")
        .get() as { name: string } | null;
      const targetHint = topDeep?.name ? `"${topDeep.name}"` : '<industry>';
      recommendedNextStep = `Step 3 (Target Market Hunt): Run \`bun run scope hunt --industry ${targetHint}\` to uncover concrete companies, decision-makers, and opportunities.`;
    } else {
      recommendedNextStep =
        'Review ranked pursuits (`bun run scope pursuits` or `bun run scope briefing`), inspect company dossiers (`bun run scope dossier "<company>"`), or capture firsthand field notes (`bun run scope note "..."`).';
    }

    return {
      workspace_dir: workspaceDir,
      initialized,
      operator_name: (profile?.name as string | null) ?? null,
      geography_mode: geographyMode,
      geography: {
        mode: geographyMode,
        home_city: (profile?.home_city as string | null) ?? null,
        home_state: (profile?.home_state as string | null) ?? null,
        origin_zip: (profile?.origin_zip as string | null) ?? null,
        cbsa_code: (profile?.cbsa_code as string | null) ?? null,
        target_states: parseJsonStringArray(profile?.target_states_json),
        target_cities: parseJsonStringArray(profile?.target_cities_json),
        tier1_cities: parseJsonStringArray(profile?.tier1_cities_json),
        tier2_cities: parseJsonStringArray(profile?.tier2_cities_json),
        tier3_cities: parseJsonStringArray(profile?.tier3_cities_json),
        allow_cold_outreach: Boolean(profile?.allow_cold_outreach),
      },
      census_api_key_configured: censusConfigured,
      agent: health,
      server,
      counts: {
        industries: {
          total: totalIndustries,
          scanned: scannedIndustries,
          deep_dived: deepDivedIndustries,
          with_opportunities: industriesWithOpportunities,
        },
        pursuits: {
          total: totalPursuits,
          pinned_or_active: activePursuits,
          opportunities: totalOpportunities,
        },
      },
      recommended_next_step: recommendedNextStep,
    };
  } finally {
    db.close();
  }
}

/**
 * `pack/industries.json` is the whole seed list, so named industries join the starter universe
 * (or the operator's existing list) rather than replacing it, whether or not the database exists yet.
 */
function mergePackIndustries(workspaceDir: string, entries: Row[]): void {
  const merged =
    readPack<Row[] | null>(workspaceDir, 'industries.json', null) ??
    (JSON.parse(readFileSync(join(import.meta.dir, '../../profiles/default-us-industries.json'), 'utf8')) as Row[]);
  for (const entry of entries) {
    const index = merged.findIndex(
      item => String(item.slug ?? '') === String(entry.slug) || String(item.name ?? '').trim().toLowerCase() === String(entry.name).trim().toLowerCase(),
    );
    if (index >= 0) merged[index] = { ...merged[index], ...entry };
    else merged.push(entry);
  }
  writePack(workspaceDir, 'industries.json', merged);
}

export function applyWorkspacePack(workspaceDir: string, rawInput: unknown) {
  const payload = packPayloadSchema.parse(rawInput);

  const validatedProfile = payload.profile
    ? parseOperatorMutation('operator_profile', stripInternal(payload.profile), { partial: true })
    : undefined;

  const validatedCapabilities = payload.capabilities?.map(item => {
    const requestedId = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : undefined;
    const cleaned = parseOperatorMutation('operator_capabilities', stripInternal(item));
    capabilitySchema.parse(cleaned);
    return { requestedId, data: cleaned };
  });
  if (validatedCapabilities) {
    const seen = new Set<string>();
    for (const cap of validatedCapabilities) {
      const key = String(cap.data.name).trim().toLowerCase();
      if (seen.has(key)) throw new Error(`Duplicate capability name: ${String(cap.data.name)}`);
      seen.add(key);
    }
  }

  const validatedOfferings = payload.offerings?.map(item => {
    const requestedId = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : undefined;
    const cleaned = parseOperatorMutation('commercial_offerings', stripInternal(item));
    offeringSchema.parse(cleaned);
    return { requestedId, data: cleaned };
  });
  if (validatedOfferings) {
    const seen = new Set<string>();
    for (const off of validatedOfferings) {
      const key = String(off.data.name).trim().toLowerCase();
      if (seen.has(key)) throw new Error(`Duplicate offering name: ${String(off.data.name)}`);
      seen.add(key);
    }
  }

  const validatedOrgs = payload.local_orgs
    ? z.array(z.object({ name: z.string().trim().min(1) }).passthrough()).parse(payload.local_orgs)
    : undefined;

  const validatedIndustries = payload.industries?.map(item => {
    const rawName = typeof item.name === 'string' ? item.name.trim() : '';
    if (!rawName) throw new Error('Each custom industry must specify a non-empty name');
    const slug = typeof item.slug === 'string' && item.slug.trim() ? item.slug.trim() : industrySlug(rawName);
    if (!slug) throw new Error(`Could not derive a valid slug for industry "${rawName}"`);
    const aliases = item.aliases !== undefined ? z.array(z.string().trim().min(1)).parse(item.aliases) : undefined;
    const cleaned = parseOperatorMutation(
      'industries',
      {
        ...stripInternal(item, ['aliases']),
        name: rawName,
        slug,
      },
      { partial: true },
    );
    return {
      dbRow: cleaned,
      packRow: {
        ...cleaned,
        name: rawName,
        slug,
        ...(aliases ? { aliases } : {}),
      },
    };
  });

  const { db } = bootstrapWorkspace(workspaceDir);
  try {
    const existingProfile = (db.query("SELECT * FROM operator_profile WHERE id='default'").get() as Row | null) ?? null;
    if (validatedProfile) {
      const effectiveName = String(validatedProfile.name ?? existingProfile?.name ?? '').trim();
      if (!effectiveName) {
        throw new Error('profile.name is required when initializing operator_profile');
      }
    }

    db.transaction(() => {
      reconcilePack(db, workspaceDir);

      if (validatedProfile || payload.operator_thesis_md !== undefined) {
        const shouldInitialize = Boolean(validatedProfile || existingProfile?.is_initialized || existingProfile?.name);
        upsertRecord(
          db,
          'operator_profile',
          {
            ...(validatedProfile ?? {}),
            ...(payload.operator_thesis_md !== undefined ? { operator_thesis_md: payload.operator_thesis_md } : {}),
            id: 'default',
            ...(shouldInitialize ? { is_initialized: 1 } : {}),
          },
          'operator',
        );
      }

      if (validatedCapabilities) {
        const existingCaps = db.query('SELECT id, name FROM operator_capabilities').all() as { id: string; name: string }[];
        const keptIds = new Set<string>();
        for (const cap of validatedCapabilities) {
          const match =
            (cap.requestedId ? existingCaps.find(r => r.id === cap.requestedId) : undefined) ??
            existingCaps.find(r => r.name.trim().toLowerCase() === String(cap.data.name).trim().toLowerCase());
          const savedId = upsertRecord(
            db,
            'operator_capabilities',
            { ...cap.data, ...(match?.id ? { id: match.id } : cap.requestedId ? { id: cap.requestedId } : {}) },
            'operator',
          );
          keptIds.add(savedId);
        }
        for (const old of existingCaps) {
          if (!keptIds.has(old.id)) {
            db.query('DELETE FROM operator_capabilities WHERE id=?').run(old.id);
          }
        }
      }

      if (validatedOfferings) {
        const existingOfferings = db.query('SELECT id, name FROM commercial_offerings').all() as { id: string; name: string }[];
        const keptIds = new Set<string>();
        for (const off of validatedOfferings) {
          const match =
            (off.requestedId ? existingOfferings.find(r => r.id === off.requestedId) : undefined) ??
            existingOfferings.find(r => r.name.trim().toLowerCase() === String(off.data.name).trim().toLowerCase());
          const savedId = upsertRecord(
            db,
            'commercial_offerings',
            { ...off.data, ...(match?.id ? { id: match.id } : off.requestedId ? { id: off.requestedId } : {}) },
            'operator',
          );
          keptIds.add(savedId);
        }
        for (const old of existingOfferings) {
          if (!keptIds.has(old.id)) {
            const inUse = db.query('SELECT 1 FROM opportunities WHERE offering_id=? LIMIT 1').get(old.id);
            if (!inUse) db.query('DELETE FROM commercial_offerings WHERE id=?').run(old.id);
          }
        }
      }

      if (validatedOrgs) {
        for (const org of validatedOrgs) {
          upsertRecord(db, 'networking_orgs', stripInternal(org as Record<string, unknown>), 'operator');
        }
      }

      if (validatedIndustries) {
        for (const ind of validatedIndustries) {
          upsertRecord(db, 'industries', ind.dbRow, 'operator');
        }
      }
    })();

    if (validatedIndustries) mergePackIndustries(workspaceDir, validatedIndustries.map(item => item.packRow));
    if (validatedOrgs) {
      writePack(workspaceDir, 'local_orgs.json', validatedOrgs);
    }
    if (payload.operator_thesis_md !== undefined) {
      writeFileSync(join(workspaceDir, 'pack', 'operator_thesis.md'), payload.operator_thesis_md);
    }

    recomputeAssessments(db);
    recordPackBaseline(workspaceDir);
    exportWorkspaceState(db, workspaceDir);
    loadPack(workspaceDir);

    const updatedProfile = (db.query("SELECT * FROM operator_profile WHERE id='default'").get() as Row | null) ?? null;
    return {
      ok: true,
      workspace_dir: workspaceDir,
      initialized: Boolean(updatedProfile?.is_initialized),
      profile: updatedProfile
        ? {
            name: (updatedProfile.name as string | null) ?? null,
            headline: (updatedProfile.headline as string | null) ?? null,
            geography_mode: String(updatedProfile.geography_mode || 'local_tiers'),
            home_city: (updatedProfile.home_city as string | null) ?? null,
            home_state: (updatedProfile.home_state as string | null) ?? null,
            cbsa_code: (updatedProfile.cbsa_code as string | null) ?? null,
            target_states: parseJsonStringArray(updatedProfile.target_states_json),
            target_cities: parseJsonStringArray(updatedProfile.target_cities_json),
            allow_cold_outreach: Boolean(updatedProfile.allow_cold_outreach),
          }
        : null,
      counts: {
        capabilities: (db.query('SELECT count(*) AS n FROM operator_capabilities').get() as { n: number }).n,
        offerings: (db.query('SELECT count(*) AS n FROM commercial_offerings').get() as { n: number }).n,
        industries: (
          db.query("SELECT count(*) AS n FROM industries WHERE coalesce(operator_status,'active') != 'dismissed'").get() as { n: number }
        ).n,
        local_orgs: (db.query('SELECT count(*) AS n FROM networking_orgs').get() as { n: number }).n,
      },
    };
  } finally {
    db.close();
  }
}

export type IndustryFilter = 'all' | 'unscanned' | 'unmapped' | 'ready' | 'local';

export function listWorkspaceIndustries(workspaceDir: string, filter: IndustryFilter = 'all', includeDismissed = false) {
  const { db } = bootstrapWorkspace(workspaceDir);
  try {
    const sql = `
      SELECT i.*, a.score_0_to_100, a.coverage_0_to_1, a.is_manual_override, a.override_reason,
        ${industryResearchColumns}
      FROM industries i
      LEFT JOIN assessments a ON a.id=(
        SELECT id FROM assessments WHERE subject_type='industry' AND subject_id=i.id
        ORDER BY is_manual_override DESC, evaluated_at DESC, id DESC LIMIT 1
      )
      ${includeDismissed ? '' : "WHERE coalesce(i.operator_status,'active') != 'dismissed'"}
      ORDER BY coalesce(a.score_0_to_100, -1) DESC, i.name
    `;
    const rows = (db.query(sql).all() as Row[]).map(row => withIndustryResearch(row, {}));
    return rows.filter(item => {
      if (filter === 'unscanned') return !item.research.scanned;
      if (filter === 'unmapped') return item.research.scanned && (!item.research.deepDive || item.research.valueChainNodes === 0);
      if (filter === 'ready') return item.research.deepDive && item.research.valueChainNodes > 0;
      if (filter === 'local') return item.research.localOpportunities > 0 || item.research.localHuntCompleted;
      return true;
    });
  } finally {
    db.close();
  }
}

export function addWorkspaceIndustry(
  workspaceDir: string,
  input: {
    name: string;
    naics?: string | string[] | null;
    category_type?: 'naics_sector' | 'custom_cross_naics';
    description?: string | null;
  },
) {
  const name = input.name?.trim();
  if (!name) throw new Error('Industry name is required');
  const slug = industrySlug(name);
  if (!slug) throw new Error(`Could not derive a valid slug from "${name}"`);

  const naicsList = Array.isArray(input.naics)
    ? input.naics.map(code => code.trim()).filter(Boolean)
    : typeof input.naics === 'string' && input.naics.trim()
      ? input.naics
          .split(/[,;\s]+/)
          .map(code => code.trim())
          .filter(Boolean)
      : [];
  for (const code of naicsList) {
    if (!/^\d{2,6}$/.test(code)) {
      throw new Error(`Invalid NAICS code "${code}". Expected 2 to 6 digits.`);
    }
  }

  const categoryType = input.category_type ?? (naicsList.length > 0 ? 'naics_sector' : 'custom_cross_naics');
  const validated = parseOperatorMutation('industries', {
    name,
    slug,
    naics_codes: naicsList,
    category_type: categoryType,
    ...(input.description !== undefined ? { description: input.description } : {}),
  });

  const { db } = bootstrapWorkspace(workspaceDir);
  try {
    const id = upsertRecord(db, 'industries', validated, 'operator');
    const customPackPath = join(workspaceDir, 'pack', 'industries.json');
    if (existsSync(customPackPath)) {
      const existingPack = readPack<Row[]>(workspaceDir, 'industries.json', []);
      const idx = existingPack.findIndex(item => String(item.slug ?? '') === slug || String(item.name ?? '').toLowerCase() === name.toLowerCase());
      const entry: Row = {
        name,
        slug,
        naics_codes: naicsList,
        category_type: categoryType,
        ...(input.description ? { description: input.description } : {}),
      };
      if (idx >= 0) existingPack[idx] = { ...existingPack[idx], ...entry };
      else existingPack.push(entry);
      writePack(workspaceDir, 'industries.json', existingPack);
    }
    recomputeAssessments(db);
    exportWorkspaceState(db, workspaceDir);
    return db.query('SELECT * FROM industries WHERE id=?').get(id) as Row;
  } finally {
    db.close();
  }
}

function resolveIndustryInput(workspaceDir: string, industryRef: string): { industry_id?: string; industry: string } {
  const { db } = bootstrapWorkspace(workspaceDir);
  try {
    const byId = db.query('SELECT id, name FROM industries WHERE id=?').get(industryRef) as { id: string; name: string } | null;
    if (byId) return { industry_id: byId.id, industry: byId.name };
    const aliases = industryAliases(readPack<Row[] | null>(workspaceDir, 'industries.json', null) ?? []);
    const matched = findIndustry(db, industryRef, aliases);
    if (matched) return { industry_id: String(matched.id), industry: String(matched.name) };
    return { industry: industryRef };
  } finally {
    db.close();
  }
}

export async function triggerWorkspaceRun(
  workspaceDir: string,
  params: {
    playbook: string;
    industry?: string;
    text?: string;
    naics?: string;
    input?: Record<string, unknown>;
    wait?: boolean;
    forceWaitInProcess?: boolean;
    explicitWorkspaceOverride?: boolean;
  },
) {
  if (!playbookNames.includes(params.playbook as PlaybookName)) {
    throw new Error(`Unknown playbook "${params.playbook}". Valid playbooks: ${playbookNames.join(', ')}`);
  }
  const playbook = params.playbook as PlaybookName;
  const runInput: Record<string, unknown> = { ...(params.input ?? {}) };
  if (params.industry) {
    Object.assign(runInput, resolveIndustryInput(workspaceDir, params.industry));
  } else if (typeof runInput.industry === 'string' && !runInput.industry_id) {
    Object.assign(runInput, resolveIndustryInput(workspaceDir, runInput.industry));
  }
  if (params.text !== undefined) runInput.text = params.text;
  if (params.naics !== undefined) runInput.naics = params.naics;

  const server = await probeLocalServer(workspaceDir, Boolean(params.explicitWorkspaceOverride));
  if (server.reachable) {
    const triggerRes = await fetch(`${server.url}/api/runs/trigger`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playbook, input: runInput }),
    });
    const payload = (await triggerRes.json()) as { id?: string; error?: string };
    if (!triggerRes.ok || !payload.id) {
      throw new Error(payload.error || `Failed to trigger ${playbook} (HTTP ${triggerRes.status})`);
    }
    const runId = payload.id;
    if (!params.wait) {
      return { id: runId, playbook, status: 'queued', via: 'server' as const };
    }
    while (true) {
      await Bun.sleep(300);
      const runsRes = await fetch(`${server.url}/api/runs`);
      if (runsRes.ok) {
        const allRuns = (await runsRes.json()) as Row[];
        const match = allRuns.find(r => r.id === runId);
        if (match && match.status !== 'queued' && match.status !== 'running') {
          return { ...match, via: 'server' as const };
        }
      }
    }
  }

  const { db } = bootstrapWorkspace(workspaceDir);
  try {
    const runner = createRunner(db, workspaceDir);
    const id = runner.trigger(playbook, runInput);
    await runner.wait(id);
    const completed = (db.query('SELECT * FROM agent_runs WHERE id=?').get(id) as Row | null) ?? { id, playbook, status: 'unknown' };
    return { ...completed, via: 'in_process' as const };
  } finally {
    db.close();
  }
}

export async function getWorkspaceRuns(
  workspaceDir: string,
  params: { id?: string; status?: string; limit?: number; explicitWorkspaceOverride?: boolean } = {},
) {
  const limit = Math.max(1, Math.min(params.limit ?? 20, 100));
  const server = await probeLocalServer(workspaceDir, Boolean(params.explicitWorkspaceOverride));
  let runs: Row[];
  if (server.reachable) {
    const res = await fetch(`${server.url}/api/runs`);
    runs = res.ok ? ((await res.json()) as Row[]) : [];
  } else {
    const { db } = bootstrapWorkspace(workspaceDir);
    try {
      runs = db.query('SELECT * FROM agent_runs ORDER BY coalesce(started_at, created_at) DESC, rowid DESC').all() as Row[];
    } finally {
      db.close();
    }
  }
  if (params.id) runs = runs.filter(r => r.id === params.id);
  if (params.status) runs = runs.filter(r => r.status === params.status);
  return runs.slice(0, limit);
}

export function listWorkspacePursuits(
  workspaceDir: string,
  params: { status?: string; tier?: number; industry_id?: string; min_coverage?: number; limit?: number } = {},
) {
  const { db } = bootstrapWorkspace(workspaceDir);
  try {
    const ctx = buildRouteContext(db, workspaceDir, createRunner(db, workspaceDir));
    let list = ctx.companyScores(params.status === 'dismissed' || params.status === 'all');
    if (params.status && params.status !== 'all') {
      list = list.filter(row => (row.operator_status ?? 'target') === params.status);
    }
    if (params.tier != null && Number.isFinite(params.tier)) {
      list = list.filter(row => Number(row.geographic_tier) === Number(params.tier));
    }
    if (params.industry_id) {
      list = list.filter(row => row.industry_id === params.industry_id);
    }
    if (params.min_coverage != null && Number.isFinite(params.min_coverage)) {
      list = list.filter(row => typeof row.coverage_0_to_1 === 'number' && row.coverage_0_to_1 >= Number(params.min_coverage));
    }
    if (params.limit != null && Number.isFinite(params.limit)) {
      list = list.slice(0, Math.max(1, params.limit));
    }
    return list;
  } finally {
    db.close();
  }
}

export function getWorkspaceDossier(workspaceDir: string, target: string) {
  const query = target?.trim();
  if (!query) throw new Error('Specify a company ID, name, or domain');
  const { db } = bootstrapWorkspace(workspaceDir);
  try {
    const ctx = buildRouteContext(db, workspaceDir, createRunner(db, workspaceDir));
    let companyId: string | null = null;
    const byId = ctx.one('SELECT id FROM companies WHERE id=?', query);
    if (byId) {
      companyId = String(byId.id);
    } else {
      const exactName = ctx.all('SELECT id, name, city, state FROM companies WHERE lower(trim(name))=lower(trim(?))', query);
      if (exactName.length === 1) {
        companyId = String(exactName[0]!.id);
      } else if (exactName.length > 1) {
        throw new Error(
          `Multiple companies match "${query}": ${exactName.map(c => `${c.name} (${[c.city, c.state].filter(Boolean).join(', ') || c.id})`).join('; ')}. Use exact company ID.`,
        );
      }
    }
    if (!companyId) {
      const domain = normalizedDomain(query);
      if (domain) {
        const byDomain = ctx.one('SELECT id FROM companies WHERE normalized_domain=? LIMIT 1', domain);
        if (byDomain) companyId = String(byDomain.id);
      }
    }
    if (!companyId) {
      const partial = ctx.all("SELECT id, name, city, state FROM companies WHERE lower(name) LIKE '%' || lower(?) || '%' LIMIT 5", query);
      if (partial.length === 1) {
        companyId = String(partial[0]!.id);
      } else if (partial.length > 1) {
        throw new Error(
          `Ambiguous company match for "${query}": ${partial.map(c => `${c.name} [${c.id}]`).join(', ')}. Specify exact ID or full name.`,
        );
      }
    }
    if (!companyId) throw new Error(`Pursuit not found: ${query}`);

    const now = new Date().toISOString();
    const company = ctx.companyScores(true).find(row => row.id === companyId) ?? ctx.one('SELECT * FROM companies WHERE id=?', companyId);
    if (!company) throw new Error(`Pursuit not found: ${query}`);
    const claims = ctx.all(
      "SELECT claims.* FROM claims JOIN evidence_links ON evidence_links.claim_id=claims.id WHERE evidence_links.subject_type='company' AND evidence_links.subject_id=? ORDER BY claims.created_at DESC",
      companyId,
    );
    const rawSources = ctx.all(
      'SELECT DISTINCT sources.* FROM sources WHERE id IN (SELECT source_id FROM claims JOIN evidence_links ON claims.id=evidence_links.claim_id WHERE evidence_links.subject_id=?)',
      companyId,
    );
    const relationships = ctx.all(
      `SELECT r.*, target_p.full_name AS target_person_name, from_p.full_name AS connector_person_name
       FROM relationships r
       JOIN people target_p ON r.to_person_id = target_p.id
       LEFT JOIN people from_p ON r.from_person_id = from_p.id
       WHERE target_p.company_id = ?`,
      companyId,
    );
    return {
      company,
      assessments: ctx.all(
        "SELECT * FROM assessments WHERE subject_type='company_handshake' AND subject_id=? ORDER BY is_manual_override DESC, evaluated_at DESC",
        companyId,
      ),
      people: ctx.all('SELECT * FROM people WHERE company_id=? ORDER BY full_name', companyId),
      relationships,
      opportunities: ctx.all('SELECT * FROM opportunities WHERE company_id=? ORDER BY updated_at DESC', companyId),
      meetings: ctx.all('SELECT * FROM meetings WHERE company_id=? ORDER BY occurred_at DESC', companyId),
      financial_events: ctx.all('SELECT * FROM financial_events WHERE company_id=? ORDER BY occurred_at DESC', companyId),
      events: ctx.withEventDates(
        ctx.all('SELECT * FROM events WHERE related_company_ids_json LIKE ? AND start_at>=? ORDER BY start_at', `%${companyId}%`, now),
      ),
      claims,
      sources: ctx.withSourceExcerpts(rawSources),
    };
  } finally {
    db.close();
  }
}

export function getTodayBriefing(workspaceDir: string) {
  const { db } = bootstrapWorkspace(workspaceDir);
  try {
    const todayPath = join(workspaceDir, 'briefs', 'TODAY.md');
    if (!existsSync(todayPath)) {
      exportWorkspaceState(db, workspaceDir);
    }
    const markdown = existsSync(todayPath) ? readFileSync(todayPath, 'utf8') : '';
    const ctx = buildRouteContext(db, workspaceDir, createRunner(db, workspaceDir));
    return {
      path: todayPath,
      markdown,
      pursuits: ctx.companyScores(false).slice(0, 15),
      events: ctx.withEventDates(
        ctx.all('SELECT e.*, o.name AS org_name FROM events e LEFT JOIN networking_orgs o ON o.id=e.org_id WHERE e.start_at>=? ORDER BY e.start_at LIMIT 10', new Date().toISOString()),
      ),
      followups: listFollowUps(db),
    };
  } finally {
    db.close();
  }
}

const HELP_TEXT = `Opportunity Scope CLI

Usage:
  bun src/cli/scope.ts <command> [options]

Commands:
  status, doctor                 Inspect workspace setup, Census/agent health, and 3-step funnel status
  apply-pack [file]              Apply JSON operator pack from <file> or stdin (profile, capabilities, offerings, industries, local_orgs, operator_thesis_md)
  industries                     List industries with Step 1/2/3 status (--filter all|unscanned|unmapped|ready|local)
  add-industry                   Add a target industry (--name "<Name>" [--naics 541511,541512] [--category naics_sector|custom_cross_naics] [--description "..."])
  run <playbook>                 Trigger a playbook (macroScan, industryDeepDive, localMarketHunt, eventScout, customMission, noteCaptureEnrich)
  scan [industry]                Step 1. Shortcut for: run macroScan [--industry <id-or-name>] [--naics <code>]
  deep-dive <industry>           Step 2. Shortcut for: run industryDeepDive --industry <id-or-name>
  hunt [industry]                Step 3. Shortcut for: run localMarketHunt [--industry <id-or-name>]
  scout                          Shortcut for: run eventScout [--industry <id-or-name>] [--text "..."]
  mission                        Shortcut for: run customMission --text "<mission>"
  note                           Shortcut for: run noteCaptureEnrich --text "<firsthand field note>"
  runs                           List recent or active research runs ([--id <id>] [--status <status>])
  pursuits                       List ranked target companies ([--status <status>] [--tier <1..4>] [--industry <id>])
  dossier <id-or-name>           Read full company dossier, decision-makers, opportunities, and evidence
  briefing                       Print today's Markdown briefing (briefs/TODAY.md)

Global Options:
  --workspace <dir>              Override workspace directory (defaults to SCOPE_WORKSPACE_DIR or ./workspace)
  --json                         Format output as JSON
  --wait                         Wait for server-dispatched run to finish
  -h, --help                     Show this help message
`;

interface ParsedArgs {
  positional: string[];
  flags: Record<string, string | boolean>;
}

function parseCliArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  const booleanFlags = new Set(['json', 'wait', 'help', 'h', 'include-dismissed']);

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      if (eq !== -1) {
        flags[token.slice(2, eq)] = token.slice(eq + 1);
      } else {
        const key = token.slice(2);
        if (booleanFlags.has(key) || i + 1 >= argv.length || argv[i + 1]!.startsWith('-')) {
          flags[key] = true;
        } else {
          flags[key] = argv[++i]!;
        }
      }
    } else if (token === '-h') {
      flags.help = true;
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

const shortcutPlaybooks: Record<string, PlaybookName> = {
  scan: 'macroScan',
  'deep-dive': 'industryDeepDive',
  hunt: 'localMarketHunt',
  scout: 'eventScout',
  mission: 'customMission',
  note: 'noteCaptureEnrich',
};

export async function runScopeCli(argv: string[], options: ScopeCliOptions = {}): Promise<ScopeCliResult> {
  const { positional, flags } = parseCliArgs(argv);
  const command = positional[0];
  const asJson = Boolean(flags.json);

  if (!command || command === 'help' || flags.help) {
    return { exitCode: 0, stdout: HELP_TEXT, stderr: '' };
  }

  const explicitWorkspace = typeof flags.workspace === 'string' ? flags.workspace : options.workspaceDir;
  const workspaceDir = resolveWorkspaceDir(explicitWorkspace);
  const explicitOverride = Boolean(explicitWorkspace);

  try {
    if (command === 'status' || command === 'doctor') {
      const status = await getScopeStatus(workspaceDir, explicitOverride);
      if (asJson) {
        return { exitCode: 0, stdout: JSON.stringify(status, null, 2), stderr: '' };
      }
      const geoSummary =
        status.geography.mode === 'us_national'
          ? 'us_national (all US)'
          : status.geography.mode === 'states'
            ? `states (${status.geography.target_states.join(', ') || 'none configured'})`
            : status.geography.mode === 'cities'
              ? `cities (${status.geography.target_cities.join('; ') || 'none configured'})`
              : `local_tiers (${[status.geography.home_city, status.geography.home_state].filter(Boolean).join(', ') || 'unset'}${status.geography.cbsa_code ? ` · CBSA ${status.geography.cbsa_code}` : ''} · T1:${status.geography.tier1_cities.length} T2:${status.geography.tier2_cities.length} T3:${status.geography.tier3_cities.length})`;
      const lines = [
        `Workspace:       ${status.workspace_dir}`,
        `Initialized:     ${status.initialized ? `yes (${status.operator_name ?? 'Unnamed'})` : 'no'}`,
        `Geography:       ${geoSummary}`,
        `Cold Outreach:   ${status.geography.allow_cold_outreach ? 'enabled' : 'warm/event-first'}`,
        `Census API Key:  ${status.census_api_key_configured ? 'configured' : 'not set'}`,
        `Agent Runner:    ${status.agent.provider} (${status.agent.ok ? status.agent.version || 'installed' : 'unavailable'} · auth: ${status.agent.hasAuth ? 'ready' : 'missing'})`,
        `Local Server:    ${status.server.reachable ? `online (${status.server.url})` : `offline (${status.server.url})`}`,
        `Industries:      ${status.counts.industries.total} active · ${status.counts.industries.scanned} scanned · ${status.counts.industries.deep_dived} deep-dived · ${status.counts.industries.with_opportunities} with opportunities`,
        `Pursuits:        ${status.counts.pursuits.total} companies (${status.counts.pursuits.pinned_or_active} pinned/active) · ${status.counts.pursuits.opportunities} opportunities`,
        `Next Step:       ${status.recommended_next_step}`,
      ];
      return { exitCode: 0, stdout: lines.join('\n'), stderr: '' };
    }

    if (command === 'apply-pack') {
      const fileArg = positional[1];
      let rawText: string;
      if (fileArg && fileArg !== '-') {
        const targetPath = resolve(fileArg);
        if (!existsSync(targetPath)) throw new Error(`Pack file not found: ${targetPath}`);
        rawText = readFileSync(targetPath, 'utf8');
      } else if (options.stdinText !== undefined) {
        rawText = options.stdinText;
      } else {
        rawText = await new Response(Bun.stdin.stream()).text();
      }
      if (!rawText.trim()) throw new Error('Expected JSON pack payload from file argument or stdin');
      const parsedJson = JSON.parse(rawText) as unknown;
      const result = applyWorkspacePack(workspaceDir, parsedJson);
      if (asJson) {
        return { exitCode: 0, stdout: JSON.stringify(result, null, 2), stderr: '' };
      }
      return {
        exitCode: 0,
        stdout: [
          `Applied operator pack in ${result.workspace_dir}`,
          `Operator: ${result.profile?.name ?? 'uninitialized'} (${result.profile?.geography_mode ?? 'local_tiers'})`,
          `Records: ${result.counts.capabilities} capabilities, ${result.counts.offerings} offerings, ${result.counts.industries} industries, ${result.counts.local_orgs} local orgs`,
        ].join('\n'),
        stderr: '',
      };
    }

    if (command === 'industries') {
      const rawFilter = typeof flags.filter === 'string' ? flags.filter : 'all';
      if (!['all', 'unscanned', 'unmapped', 'ready', 'local'].includes(rawFilter)) {
        throw new Error(`Invalid --filter "${rawFilter}". Choose all, unscanned, unmapped, ready, or local.`);
      }
      const list = listWorkspaceIndustries(workspaceDir, rawFilter as IndustryFilter, Boolean(flags['include-dismissed']));
      if (asJson) {
        return { exitCode: 0, stdout: JSON.stringify(list, null, 2), stderr: '' };
      }
      if (!list.length) return { exitCode: 0, stdout: `No industries matching filter "${rawFilter}".`, stderr: '' };
      const lines = list.map(ind => {
        const score = ind.score_0_to_100 != null ? `${Math.round(Number(ind.score_0_to_100))}/100` : 'unscored';
        const step1 = ind.research.scanned ? 'S1:scanned' : 'S1:pending';
        const step2 = ind.research.deepDive && ind.research.valueChainNodes > 0 ? `S2:mapped(${ind.research.valueChainNodes})` : 'S2:pending';
        const step3 = ind.research.localOpportunities > 0 ? `S3:${ind.research.localOpportunities} opps` : ind.research.localHuntCompleted ? 'S3:hunted(0)' : 'S3:pending';
        return `- ${String(ind.name)} [${String(ind.id)}] · ${score} · ${step1} · ${step2} · ${step3}`;
      });
      return { exitCode: 0, stdout: lines.join('\n'), stderr: '' };
    }

    if (command === 'add-industry') {
      const name = typeof flags.name === 'string' ? flags.name : positional[1];
      if (!name) throw new Error('Pass --name "<Industry Name>"');
      const rawCategory = typeof flags.category === 'string' ? flags.category : undefined;
      if (rawCategory && rawCategory !== 'naics_sector' && rawCategory !== 'custom_cross_naics') {
        throw new Error('Invalid --category. Choose naics_sector or custom_cross_naics.');
      }
      const category = rawCategory as 'naics_sector' | 'custom_cross_naics' | undefined;
      const row = addWorkspaceIndustry(workspaceDir, {
        name,
        naics: typeof flags.naics === 'string' ? flags.naics : undefined,
        category_type: category,
        description: typeof flags.description === 'string' ? flags.description : undefined,
      });
      if (asJson) return { exitCode: 0, stdout: JSON.stringify(row, null, 2), stderr: '' };
      return { exitCode: 0, stdout: `Added industry "${String(row.name)}" (${String(row.id)}, slug: ${String(row.slug)})`, stderr: '' };
    }

    if (command === 'run' || command in shortcutPlaybooks) {
      const isShortcut = command in shortcutPlaybooks;
      const playbook = isShortcut ? shortcutPlaybooks[command]! : positional[1];
      if (!playbook) throw new Error(`Specify a playbook: ${playbookNames.join(', ')}`);
      const extraPositional = isShortcut ? positional.slice(1).join(' ').trim() : positional.slice(2).join(' ').trim();
      const industryArg =
        typeof flags.industry === 'string'
          ? flags.industry
          : (playbook === 'macroScan' || playbook === 'industryDeepDive' || playbook === 'localMarketHunt') && extraPositional
            ? extraPositional
            : undefined;
      const textArg =
        typeof flags.text === 'string'
          ? flags.text
          : (playbook === 'customMission' || playbook === 'noteCaptureEnrich' || playbook === 'eventScout') && extraPositional
            ? extraPositional
            : undefined;
      const naicsArg = typeof flags.naics === 'string' ? flags.naics : undefined;

      const result = (await triggerWorkspaceRun(workspaceDir, {
        playbook,
        industry: industryArg,
        text: textArg,
        naics: naicsArg,
        wait: Boolean(flags.wait),
        explicitWorkspaceOverride: explicitOverride,
      })) as Row;
      const failed = result.status === 'failed';
      if (asJson) {
        return { exitCode: failed ? 1 : 0, stdout: JSON.stringify(result, null, 2), stderr: '' };
      }
      const summary = result.result_summary ?? result.error_message ?? '';
      return {
        exitCode: failed ? 1 : 0,
        stdout: `Run ${String(result.id)} (${playbook} via ${String(result.via)}): ${String(result.status)}${summary ? ` — ${String(summary)}` : ''}`,
        stderr: '',
      };
    }

    if (command === 'runs') {
      const runs = await getWorkspaceRuns(workspaceDir, {
        id: typeof flags.id === 'string' ? flags.id : undefined,
        status: typeof flags.status === 'string' ? flags.status : undefined,
        limit: typeof flags.limit === 'string' ? Number(flags.limit) : undefined,
        explicitWorkspaceOverride: explicitOverride,
      });
      if (asJson) return { exitCode: 0, stdout: JSON.stringify(runs, null, 2), stderr: '' };
      if (!runs.length) return { exitCode: 0, stdout: 'No agent runs recorded.', stderr: '' };
      const lines = runs.map(
        r => `- ${String(r.id)} · ${String(r.playbook)} · ${String(r.status)}${r.result_summary ? ` — ${String(r.result_summary)}` : r.error_message ? ` — ${String(r.error_message)}` : ''}`,
      );
      return { exitCode: 0, stdout: lines.join('\n'), stderr: '' };
    }

    if (command === 'pursuits') {
      const list = listWorkspacePursuits(workspaceDir, {
        status: typeof flags.status === 'string' ? flags.status : undefined,
        tier: typeof flags.tier === 'string' ? Number(flags.tier) : undefined,
        industry_id: typeof flags.industry === 'string' ? flags.industry : undefined,
        limit: typeof flags.limit === 'string' ? Number(flags.limit) : undefined,
      });
      if (asJson) return { exitCode: 0, stdout: JSON.stringify(list, null, 2), stderr: '' };
      if (!list.length) return { exitCode: 0, stdout: 'No pursuits found.', stderr: '' };
      const lines = list.map(p => {
        const score = p.score_0_to_100 != null ? `${Math.round(Number(p.score_0_to_100))}/100` : 'unscored';
        const loc = [p.city, p.state].filter(Boolean).join(', ');
        return `- ${String(p.name)}${loc ? ` (${loc})` : ''} [${String(p.id)}] · ${score} · ${String(p.operator_status ?? 'target')}${p.why_now_summary ? ` — ${String(p.why_now_summary)}` : ''}`;
      });
      return { exitCode: 0, stdout: lines.join('\n'), stderr: '' };
    }

    if (command === 'dossier') {
      const target = positional.slice(1).join(' ').trim() || (typeof flags.id === 'string' ? flags.id : '');
      if (!target) throw new Error('Usage: dossier <company-id-or-name>');
      const dossier = getWorkspaceDossier(workspaceDir, target);
      if (asJson) return { exitCode: 0, stdout: JSON.stringify(dossier, null, 2), stderr: '' };
      const c = dossier.company;
      const topAssessment = dossier.assessments[0];
      const lines = [
        `# ${String(c.name)} (${String(c.id)})`,
        `Location: ${[c.city, c.state].filter(Boolean).join(', ') || 'Unverified'}${c.geographic_tier != null ? ` · Tier ${String(c.geographic_tier)}` : ''}`,
        `Status: ${String(c.operator_status ?? 'target')} · Authority: ${String(c.facility_role ?? 'unknown')} (${String(c.local_purchasing_authority ?? 'unknown')})`,
        `Handshake Score: ${c.score_0_to_100 != null ? `${Math.round(Number(c.score_0_to_100))}/100 (${Math.round(Number(c.coverage_0_to_1 ?? 0) * 100)}% coverage)` : 'Unscored'}`,
        `Why Now: ${String(c.why_now_summary ?? 'Unverified')}`,
        ...(topAssessment?.what_to_verify_next ? [`Verify Next: ${String(topAssessment.what_to_verify_next)}`] : []),
        ...(c.disconfirming_notes ? [`Counterevidence: ${String(c.disconfirming_notes)}`] : []),
        '',
        `People (${dossier.people.length}):`,
        ...(dossier.people.length
          ? dossier.people.map(p => `  - ${String(p.full_name)} (${String(p.role_title ?? 'Role unverified')}) · authority: ${String(p.purchasing_authority ?? 'unknown')}`)
          : ['  - None recorded']),
        '',
        `Opportunities (${dossier.opportunities.length}):`,
        ...(dossier.opportunities.length
          ? dossier.opportunities.map(o => `  - ${String(o.title)} [${String(o.stage ?? 'target_identified')}]${o.next_action ? ` · Next: ${String(o.next_action)}` : ''}`)
          : ['  - None recorded']),
      ];
      return { exitCode: 0, stdout: lines.join('\n'), stderr: '' };
    }

    if (command === 'briefing') {
      const briefing = getTodayBriefing(workspaceDir);
      if (asJson) return { exitCode: 0, stdout: JSON.stringify(briefing, null, 2), stderr: '' };
      return { exitCode: 0, stdout: briefing.markdown, stderr: '' };
    }

    return {
      exitCode: 1,
      stdout: '',
      stderr: `Unknown command "${command}". Run with --help for usage.`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (asJson) {
      return { exitCode: 1, stdout: JSON.stringify({ error: message }, null, 2), stderr: '' };
    }
    return { exitCode: 1, stdout: '', stderr: `Error: ${message}` };
  }
}

if (import.meta.main) {
  const res = await runScopeCli(process.argv.slice(2));
  if (res.stdout) process.stdout.write(res.stdout.endsWith('\n') ? res.stdout : `${res.stdout}\n`);
  if (res.stderr) process.stderr.write(res.stderr.endsWith('\n') ? res.stderr : `${res.stderr}\n`);
  process.exit(res.exitCode);
}
