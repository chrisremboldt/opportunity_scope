import type { Database, SQLQueryBindings } from 'bun:sqlite';
import { canonicalTables, operatorLockableTables } from './schema';
import { matchingEvents, matchingOrganizations, normalizedDomain } from './identities';
export { normalizedDomain } from './identities';
export type Row = Record<string, unknown>;
export type WriteSource = 'agent' | 'operator' | 'public_data';
const indexed = new Set(['industries','companies','people','opportunities','claims','events','meetings']);
const protectedTables = new Set<string>(operatorLockableTables);
const internalColumns = new Set(['id','operator_locked','operator_locked_fields_json','created_by','created_at','updated_at','run_id']);
const researchDepth = ['seeded', 'scanned', 'deep_dived'];
const unknownableFields = new Set(['address_precision', 'cash_conversion_signal', 'demand_durability', 'ownership_type', 'facility_role', 'local_purchasing_authority', 'financial_health_signal', 'purchasing_authority', 'procurement_friction', 'margin_profile', 'pricing_power', 'vendor_noise_level']);

/** Null means an older or malformed lock whose protected fields cannot be determined. */
export function lockedFields(row: Row): Set<string> | null {
  if (Number(row.operator_locked) !== 1) return new Set();
  try {
    const fields = JSON.parse(String(row.operator_locked_fields_json));
    return Array.isArray(fields) && fields.every(field => typeof field === 'string') ? new Set(fields) : null;
  } catch { return null; }
}
function dbValue(value: unknown): SQLQueryBindings {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'object') return JSON.stringify(value);
  return value as SQLQueryBindings;
}
export function upsertRecord(db: Database, table: string, input: Row, source: WriteSource = 'agent'): string {
  if (!canonicalTables.includes(table)) throw new Error(`Unknown table: ${table}`);
  const columns = new Set((db.query(`PRAGMA table_info("${table}")`).all() as {name:string}[]).map(x=>x.name));
  const row: Row = {};
  for (const [key,value] of Object.entries(input)) {
    const col = columns.has(key) ? key : columns.has(`${key}_json`) ? `${key}_json` : null;
    if (col && value !== undefined && (value !== null || source === 'operator')) row[col] = value;
  }
  if (table === 'companies') {
    // A deliberately cleared website also clears and protects its derived identity.
    if (source === 'operator' && Object.hasOwn(row,'website') && row.website === null) row.normalized_domain = null;
    const domain = normalizedDomain(row.normalized_domain ?? row.website);
    if (domain) row.normalized_domain = domain;
    if (domain) {
      const existing=(db.query('SELECT id FROM companies WHERE normalized_domain = ? LIMIT 1').get(domain) as {id:string}|null)?.id;
      if (existing && row.id && String(row.id)!==existing && source==='operator') throw new Error('Another company already uses this domain');
      if (existing) row.id=existing;
    }
    if (!row.id && typeof row.name === 'string' && typeof row.city === 'string' && row.city.trim() && typeof row.state === 'string' && row.state.trim()) {
      const matches=db.query('SELECT id,normalized_domain FROM companies WHERE lower(name)=lower(?) AND lower(city)=lower(?) AND lower(state)=lower(?) LIMIT 2').all(row.name,row.city,row.state) as {id:string,normalized_domain:string|null}[];
      if(matches.length===1 && (!domain || !matches[0]!.normalized_domain || matches[0]!.normalized_domain===domain)) row.id=matches[0]!.id;
    }
  }
  if (table === 'industries' && row.slug) {
    const match = db.query('SELECT id FROM industries WHERE slug=?').get(String(row.slug)) as { id: string } | null;
    if (match && source === 'operator' && row.id && row.id !== match.id) throw new Error('Another industry already uses this slug');
    if (match) row.id = match.id;
  }
  if (table === 'evidence_links' && row.claim_id && row.subject_type && row.subject_id) {
    const match = db.query('SELECT id FROM evidence_links WHERE claim_id=? AND subject_type=? AND subject_id=?')
      .get(String(row.claim_id), String(row.subject_type), String(row.subject_id)) as { id: string } | null;
    if (match) row.id = match.id;
  }
  if (table === 'events' || table === 'networking_orgs') {
    if (table === 'events') for (const field of ['start_at', 'end_at']) {
      if (typeof row[field] === 'string' && Number.isFinite(Date.parse(row[field]))) row[field] = new Date(row[field]).toISOString();
    }
    if (!row.id || !db.query(`SELECT id FROM "${table}" WHERE id=?`).get(String(row.id))) {
      const matches = table === 'events' ? matchingEvents(db, row) : matchingOrganizations(db, row);
      if (matches.length === 1) {
        row.id = matches[0]!.id;
        // Research may match an organization under a shorter or longer name, or an event under
        // a differently recorded organizer. Keep the name and organizer already on record.
        if (table === 'networking_orgs' && source !== 'operator') delete row.name;
        if (table === 'events' && source !== 'operator' && matches[0]!.org_id != null) delete row.org_id;
      }
    }
  }
  row.id ??= crypto.randomUUID();
  const id = String(row.id);
  const old = db.query(`SELECT * FROM "${table}" WHERE id = ?`).get(id) as Row | null;
  // Never accept lock bookkeeping or private notes from autonomous output.
  delete row.operator_locked_fields_json;
  if (source !== 'operator') {
    delete row.private_notes; delete row.operator_notes; delete row.debrief_notes; delete row.raw_notes; delete row.operator_locked;
    if (old && ((table === 'operator_profile' && Number(old.is_initialized) === 1) || (table === 'assessments' && Number(old.is_manual_override) === 1) || (table === 'relationships' && Number(old.is_private) === 1))) return id;
    if (old) {
      const locked = lockedFields(old);
      if (!locked) return id;
      for (const key of Object.keys(row)) {
        if (locked.has(key) || (key === 'normalized_domain' && locked.has('website'))) delete row[key];
        // Structured model output uses empty placeholders for information it did not find.
        if (old[key] != null && ((typeof row[key] === 'string' && !String(row[key]).trim()) ||
          (Array.isArray(row[key]) && (row[key] as unknown[]).length === 0) ||
          (unknownableFields.has(key) && ['unknown', 'operating_site_unknown_authority'].includes(String(row[key]))))) delete row[key];
      }
      if (table === 'industries' && researchDepth.indexOf(String(row.research_depth)) < researchDepth.indexOf(String(old.research_depth))) delete row.research_depth;
      if (table === 'opportunities') {
        if (old.stage != null) delete row.stage;
        if (old.validation_level != null) delete row.validation_level;
      }
      if (table === 'events' && old.attendance_status != null) delete row.attendance_status;
      delete row.created_at;
      if (Object.keys(row).every(key => internalColumns.has(key))) return id;
    }
  }
  if (source === 'operator' && protectedTables.has(table)) {
    // Preserve legacy full-row locks; new locks record even explicit null edits.
    const locked = old ? lockedFields(old) : new Set<string>();
    if (locked) {
      for (const key of Object.keys(row)) if (!internalColumns.has(key)) locked.add(key);
      row.operator_locked_fields_json = JSON.stringify([...locked].sort());
    }
    row.operator_locked = 1;
  }
  if (columns.has('created_by') && !old) row.created_by = source; else if (old) delete row.created_by;
  if (columns.has('updated_at')) row.updated_at = new Date().toISOString();
  if (columns.has('created_at') && !row.created_at && !old) row.created_at = new Date().toISOString();
  const keys = Object.keys(row); const values = keys.map(k=>dbValue(row[k]));
  const updates = keys.filter(k=>k!=='id').map(k=>`"${k}"=excluded."${k}"`).join(',');
  db.query(`INSERT INTO "${table}" (${keys.map(k=>`"${k}"`).join(',')}) VALUES (${keys.map(()=>'?').join(',')}) ON CONFLICT(id) ${updates ? `DO UPDATE SET ${updates}` : 'DO NOTHING'}`).run(...values);
  if (indexed.has(table)) {
    const current = db.query(`SELECT * FROM "${table}" WHERE id=?`).get(id) as Row;
    db.query('DELETE FROM search_fts WHERE subject_type=? AND subject_id=?').run(table,id);
    const title = String(current.name ?? current.full_name ?? current.title ?? current.statement ?? '');
    db.query('INSERT INTO search_fts(subject_type,subject_id,title,body) VALUES(?,?,?,?)').run(table,id,title,Object.values(current).filter(v=>typeof v==='string').join(' '));
  }
  return id;
}
export function rebuildSearchIndex(db: Database): void {
  db.exec('DELETE FROM search_fts');
  for (const table of indexed) for (const row of db.query(`SELECT * FROM "${table}"`).all() as Row[]) {
    const title = String(row.name ?? row.full_name ?? row.title ?? row.statement ?? '');
    db.query('INSERT INTO search_fts(subject_type,subject_id,title,body) VALUES(?,?,?,?)').run(table,String(row.id),title,Object.values(row).filter(v=>typeof v==='string').join(' '));
  }
}
