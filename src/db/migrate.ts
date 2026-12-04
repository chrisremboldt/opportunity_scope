import type { Database } from 'bun:sqlite';
import { tableDefinitions, operatorLockableTables } from './schema';
export function migrate(db: Database): void {
  for (const [table, columns] of Object.entries(tableDefinitions)) db.exec(`CREATE TABLE IF NOT EXISTS "${table}" (${columns})`);
  for (const table of Object.keys(tableDefinitions)) {
    const names=new Set((db.query(`PRAGMA table_info("${table}")`).all() as {name:string}[]).map(x=>x.name));
    if (table === 'operator_profile' && !names.has('home_time_zone')) db.exec('ALTER TABLE operator_profile ADD COLUMN home_time_zone TEXT');
    for (const column of ['created_by','run_id','created_at']) if (!names.has(column)) db.exec(`ALTER TABLE "${table}" ADD COLUMN "${column}" TEXT`);
    if ((operatorLockableTables as readonly string[]).includes(table) && !names.has('operator_locked_fields_json')) db.exec(`ALTER TABLE "${table}" ADD COLUMN operator_locked_fields_json TEXT`);
    if (table === 'operator_profile' && !names.has('geography_mode')) db.exec("ALTER TABLE operator_profile ADD COLUMN geography_mode TEXT DEFAULT 'local_tiers'");
    if (table === 'operator_profile') for (const column of ['target_states_json', 'target_cities_json']) {
      if (!names.has(column)) db.exec(`ALTER TABLE operator_profile ADD COLUMN ${column} TEXT`);
    }
    if (table === 'operator_profile') for (const column of ['target_buyer_revenue_min_usd', 'target_buyer_revenue_max_usd']) {
      if (!names.has(column)) db.exec(`ALTER TABLE operator_profile ADD COLUMN ${column} REAL`);
    }
    if (table === 'operator_profile' && !names.has('target_buyer_employee_min')) db.exec('ALTER TABLE operator_profile ADD COLUMN target_buyer_employee_min INTEGER');
    if (table === 'operator_profile' && !names.has('target_buyer_employee_max')) db.exec('ALTER TABLE operator_profile ADD COLUMN target_buyer_employee_max INTEGER');
    if (table === 'operator_profile' && !names.has('prefer_owner_led_buyers')) db.exec('ALTER TABLE operator_profile ADD COLUMN prefer_owner_led_buyers INTEGER DEFAULT 0');
    if (table === 'operator_profile' && !names.has('allow_cold_outreach')) db.exec('ALTER TABLE operator_profile ADD COLUMN allow_cold_outreach INTEGER DEFAULT 0');
    if (table === 'evidence_links' && !names.has('assessment_dimensions_json')) db.exec('ALTER TABLE evidence_links ADD COLUMN assessment_dimensions_json TEXT');
    if (table === 'meetings' && !names.has('approved_budget_usd')) db.exec('ALTER TABLE meetings ADD COLUMN approved_budget_usd REAL');
    if (table === 'assessments' && !names.has('effective_dimensions_json')) db.exec('ALTER TABLE assessments ADD COLUMN effective_dimensions_json TEXT');
    if (['commercial_offerings','relationships','networking_orgs','events'].includes(table) && !names.has('operator_locked')) db.exec(`ALTER TABLE "${table}" ADD COLUMN operator_locked INTEGER DEFAULT 0`);
  }
  db.exec('CREATE INDEX IF NOT EXISTS companies_domain_idx ON companies(normalized_domain)');
  db.exec('CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(subject_type UNINDEXED, subject_id UNINDEXED, title, body)');
}
