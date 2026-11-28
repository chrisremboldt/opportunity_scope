import type { Database, SQLQueryBindings } from 'bun:sqlite';
import { findIndustry, industryAliases, matchingEvents, matchingOrganizations, organizationForEvent } from './identities';
import { lockedFields, rebuildSearchIndex, type Row } from './upsert';

const historyFields = new Set(['id', 'slug', 'created_at', 'updated_at', 'created_by', 'run_id', 'operator_locked', 'operator_locked_fields_json']);
const depths = ['seeded', 'scanned', 'deep_dived'];

function strings(json: unknown): string[] {
  try {
    const values: unknown = JSON.parse(String(json));
    return Array.isArray(values) ? values.filter(value => typeof value === 'string') : [];
  } catch { return []; }
}

function mergeDuplicate(db: Database, table: string, subject: string, canonical: Row, duplicate: Row, references: [string, string][]) {
  const target = String(canonical.id);
  const source = String(duplicate.id);
  const locked = lockedFields(canonical);
  const updates = Object.fromEntries(Object.entries(duplicate).filter(([field, value]) => locked && !locked.has(field) && !historyFields.has(field) && canonical[field] == null && value != null));
  if (table === 'industries' && locked && !locked.has('research_depth') && depths.indexOf(String(duplicate.research_depth)) > depths.indexOf(String(canonical.research_depth))) {
    updates.research_depth = duplicate.research_depth;
  }
  if (table === 'events' && locked) for (const field of ['related_company_ids_json', 'confirmed_speakers_sponsors_json']) {
    const existing = strings(canonical[field]);
    const union = [...new Set([...existing, ...strings(duplicate[field])])];
    if (!locked.has(field) && union.length > existing.length) updates[field] = JSON.stringify(union);
  }
  if (Object.keys(updates).length) {
    db.query(`UPDATE "${table}" SET ${Object.keys(updates).map(field => `"${field}"=?`).join(',')} WHERE id=?`)
      .run(...Object.values(updates) as SQLQueryBindings[], target);
  }
  for (const [refTable, column] of references) db.query(`UPDATE "${refTable}" SET "${column}"=? WHERE "${column}"=?`).run(target, source);
  const sharedLinks = db.query(`
    SELECT a.id, a.assessment_dimensions_json AS existing, b.assessment_dimensions_json AS incoming
    FROM evidence_links a JOIN evidence_links b ON a.claim_id=b.claim_id AND a.subject_type=b.subject_type
    WHERE a.subject_type=? AND a.subject_id=? AND b.subject_id=? AND b.assessment_dimensions_json IS NOT NULL
  `).all(subject, target, source) as Row[];
  for (const link of sharedLinks) {
    const dimensions = [...new Set([...strings(link.existing), ...strings(link.incoming)])].sort();
    db.query('UPDATE evidence_links SET assessment_dimensions_json=? WHERE id=?').run(JSON.stringify(dimensions), String(link.id));
  }
  db.query('UPDATE OR IGNORE evidence_links SET subject_id=? WHERE subject_type=? AND subject_id=?').run(target, subject, source);
  db.query('DELETE FROM evidence_links WHERE subject_type=? AND subject_id=?').run(subject, source);
  db.query('UPDATE assessments SET subject_id=? WHERE subject_type=? AND subject_id=?').run(target, subject, source);
  db.query(`DELETE FROM "${table}" WHERE id=?`).run(source);
}

/** Fold old duplicate identities into their canonical records while retaining dependent rows. */
export function repairIdentities(db: Database, seeds: Row[]): boolean {
  const aliases = industryAliases(seeds);
  return db.transaction(() => {
    let changed = false;
    const ordered = (table: string) => db.query(`SELECT * FROM "${table}" ORDER BY operator_locked DESC, created_at, id`).all() as Row[];

    for (const table of ['networking_orgs', 'events'] as const) {
      const all = ordered(table);
      const order = new Map(all.map((row, index) => [row.id, index]));
      const matching = table === 'events' ? matchingEvents : matchingOrganizations;
      const references: [string, string][] = table === 'events' ? [['meetings', 'event_id']] : [['events', 'org_id'], ['relationships', 'org_id']];
      for (const duplicate of [...all].reverse()) {
        if (duplicate.operator_locked === 1) continue;
        const matches = matching(db, duplicate).filter(row => row.id !== duplicate.id);
        const canonical = matches.sort((a, b) => order.get(a.id)! - order.get(b.id)!)[0];
        if (!canonical || order.get(canonical.id)! >= order.get(duplicate.id)!) continue;
        // A sparse row can match otherwise incompatible locations or organizers. Keep those separate.
        const compatibleWithCanonical = matching(db, canonical).map(row => row.id);
        if (matches.some(row => !compatibleWithCanonical.includes(row.id))) continue;
        mergeDuplicate(db, table, table === 'events' ? 'event' : 'networking_org', canonical, duplicate, references);
        changed = true;
      }
      if (table === 'networking_orgs') {
        for (const event of db.query('SELECT * FROM events WHERE org_id IS NULL AND source_url IS NOT NULL').all() as Row[]) {
          const fields = lockedFields(event);
          const orgId = fields && !fields.has('org_id') ? organizationForEvent(db, null, event) : null;
          if (!orgId) continue;
          db.query('UPDATE events SET org_id=? WHERE id=?').run(orgId, String(event.id));
          changed = true;
        }
      }
    }

    for (const duplicate of ordered('industries')) {
      if (duplicate.operator_locked === 1 || typeof duplicate.name !== 'string' || !aliases.has(duplicate.name.trim().toLowerCase())) continue;
      const canonical = findIndustry(db, duplicate.name, aliases);
      if (!canonical || canonical.id === duplicate.id) continue;
      mergeDuplicate(db, 'industries', 'industry', canonical, duplicate, [
        ['value_chain_nodes', 'industry_id'], ['buyer_segments', 'industry_id'], ['companies', 'industry_id'], ['events', 'industry_id'],
      ]);
      changed = true;
    }
    if (changed) rebuildSearchIndex(db);
    return changed;
  })();
}
