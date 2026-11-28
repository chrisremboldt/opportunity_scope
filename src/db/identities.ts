import type { Database } from 'bun:sqlite';
import type { Row } from './upsert';

const key = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase() : '';

export function normalizedDomain(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try { return new URL(value.includes('://') ? value : `https://${value}`).hostname.toLowerCase().replace(/^www\./, ''); }
  catch { return null; }
}

export const industrySlug = (name: string) => key(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function industryAliases(seeds: Row[]) {
  const aliases = new Map<string, { slug: string; name: string }>();
  const ambiguous = new Set<string>();
  for (const seed of seeds) {
    if (typeof seed.slug !== 'string' || typeof seed.name !== 'string' || !Array.isArray(seed.aliases)) continue;
    for (const alias of seed.aliases) {
      const name = key(alias);
      if (!name) continue;
      if (aliases.has(name) && aliases.get(name)?.slug !== seed.slug) ambiguous.add(name);
      aliases.set(name, { slug: seed.slug, name: seed.name });
    }
  }
  for (const name of ambiguous) aliases.delete(name);
  return aliases;
}

export function findIndustry(db: Database, name: string | null, aliases?: ReturnType<typeof industryAliases>): Row | null {
  if (!name) return null;
  const canonical = aliases?.get(key(name));
  const slug = canonical?.slug ?? industrySlug(name);
  const slugMatch = slug ? db.query('SELECT * FROM industries WHERE slug=?').get(slug) as Row | null : null;
  if (slugMatch) return slugMatch;
  // Older scans rewrote some seeded slugs from the display name.
  const matches = db.query('SELECT * FROM industries WHERE lower(trim(name))=? LIMIT 2').all(key(canonical?.name ?? name)) as Row[];
  return matches.length === 1 ? matches[0]! : null;
}

function compatible(a: unknown, b: unknown) {
  return !key(a) || !key(b) || key(a) === key(b);
}

function sameArea(a: Row, b: Row) {
  return compatible(a.city, b.city) && compatible(a.state, b.state);
}

/** Two hosts are one site when they are equal or one is a subdomain of the other. */
function sameSite(a: string | null, b: string | null) {
  return !!a && !!b && (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`));
}

const nameWords = (value: unknown) => new Set(key(value).split(/[^\p{L}\p{N}]+/u).filter(Boolean));

function oneNameContainsTheOther(a: unknown, b: unknown) {
  const [shorter, longer] = [nameWords(a), nameWords(b)].sort((x, y) => x.size - y.size) as [Set<string>, Set<string>];
  return shorter.size > 0 && [...shorter].every(word => longer.has(word));
}

export function matchingOrganizations(db: Database, input: Row): Row[] {
  if (!key(input.name)) return [];
  const candidates = db.query('SELECT * FROM networking_orgs WHERE lower(trim(name))=?').all(key(input.name)) as Row[];
  const domain = normalizedDomain(input.website);
  const named = candidates.filter(row => sameArea(row, input) && compatible(normalizedDomain(row.website), domain));
  if (named.length || !domain) return named;
  // Research shortens and expands organization names. One site, one area and one name
  // inside the other identify the organization already on record. Anything less certain stays separate.
  const renamed = (db.query('SELECT * FROM networking_orgs WHERE website IS NOT NULL').all() as Row[]).filter(row =>
    sameSite(normalizedDomain(row.website), domain) && sameArea(row, input) && oneNameContainsTheOther(row.name, input.name));
  return renamed.length === 1 ? renamed : [];
}

export function organizationForEvent(db: Database, name: string | null, event: Row): string | null {
  const named = name ? matchingOrganizations(db, { name }) : [];
  if (named.length === 1) return String(named[0]!.id);
  if (name && !named.length) return null;
  const sameState = named.filter(org => compatible(org.state, event.state));
  if (sameState.length === 1) return String(sameState[0]!.id);
  const domain = normalizedDomain(event.source_url);
  if (!domain) return null;
  const candidates = name ? named : db.query('SELECT * FROM networking_orgs').all() as Row[];
  const hostedBy = candidates.filter(org => {
    const host = normalizedDomain(org.website);
    return host && (domain === host || domain.endsWith(`.${host}`));
  });
  return hostedBy.length === 1 ? String(hostedBy[0]!.id) : null;
}

export function matchingEvents(db: Database, input: Row): Row[] {
  if (!key(input.title) || typeof input.start_at !== 'string') return [];
  const candidates = db.query('SELECT * FROM events WHERE lower(trim(title))=? AND julianday(start_at)=julianday(?)')
    .all(key(input.title), input.start_at) as Row[];
  // The same title at the same instant published on the same site is one event, however its organizer was recorded.
  const site = normalizedDomain(input.source_url);
  return candidates.filter(row => sameArea(row, input) &&
    (compatible(row.org_id, input.org_id) || sameSite(normalizedDomain(row.source_url), site)));
}
