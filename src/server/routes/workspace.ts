import type { Hono } from 'hono';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalTables } from '../../db/schema';
import { rebuildSearchIndex, upsertRecord } from '../../db/upsert';
import { recomputeAssessments } from '../../shared/scoring';
import {
  assessmentOverrideSchema,
  backupRestoreInputSchema,
  gitSyncInputSchema,
  onboardingInputSchema,
  parseOperatorMutation,
} from '../../shared/schemas';
import { reconcilePack } from '../../workspace/packReconcile';
import { gitSync, gitWorkspaceStatus } from '../../workspace/sync';
import type { RouteContext } from './context';

export function registerWorkspaceRoutes(app: Hono, ctx: RouteContext) {
  const { db, workspaceDir, runner, all, one, profile, sync, requireRow, body, save, withSourceExcerpts } = ctx;

  app.get('/api/workspace/status', c => c.json(gitWorkspaceStatus(workspaceDir)));

  app.post('/api/workspace/git-sync', async c => {
    const data = gitSyncInputSchema.parse(await body(c));
    sync();
    return c.json(await gitSync(workspaceDir, data.summary || 'workspace update', data.push === true));
  });

  app.get('/api/profile', c => c.json(profile()));

  app.put('/api/profile', async c => {
    const data = parseOperatorMutation('operator_profile', await body(c), { partial: true });
    save('operator_profile', { ...data, id: 'default' });
    return c.json(profile());
  });

  app.get('/api/capabilities', c => c.json(all('SELECT * FROM operator_capabilities ORDER BY kind, proficiency DESC, name')));
  app.post('/api/capabilities', async c => c.json({ id: save('operator_capabilities', parseOperatorMutation('operator_capabilities', await body(c))) }, 201));
  app.patch('/api/capabilities/:id', async c => {
    requireRow('operator_capabilities', c.req.param('id'));
    return c.json({ id: save('operator_capabilities', { ...parseOperatorMutation('operator_capabilities', await body(c), { partial: true }), id: c.req.param('id') }) });
  });
  app.delete('/api/capabilities/:id', c => {
    const id = c.req.param('id');
    requireRow('operator_capabilities', id);
    reconcilePack(db, workspaceDir);
    db.query('DELETE FROM operator_capabilities WHERE id=?').run(id);
    sync();
    return c.json({ deleted: true });
  });

  app.get('/api/offerings', c => c.json(all('SELECT * FROM commercial_offerings ORDER BY typical_price_min_usd, name')));
  app.post('/api/offerings', async c => c.json({ id: save('commercial_offerings', parseOperatorMutation('commercial_offerings', await body(c))) }, 201));
  app.patch('/api/offerings/:id', async c => {
    requireRow('commercial_offerings', c.req.param('id'));
    return c.json({ id: save('commercial_offerings', { ...parseOperatorMutation('commercial_offerings', await body(c), { partial: true }), id: c.req.param('id') }) });
  });
  app.delete('/api/offerings/:id', c => {
    const id = c.req.param('id');
    requireRow('commercial_offerings', id);
    if (one('SELECT id FROM opportunities WHERE offering_id=? LIMIT 1', id)) {
      throw new Error('Cannot delete an offering referenced by an existing opportunity');
    }
    reconcilePack(db, workspaceDir);
    db.query('DELETE FROM commercial_offerings WHERE id=?').run(id);
    sync();
    return c.json({ deleted: true });
  });

  app.post('/api/assessments/override', async c => {
    const data = assessmentOverrideSchema.parse(await body(c));
    const table = data.subject_type === 'industry' ? 'industries' : data.subject_type === 'buyer_segment' ? 'buyer_segments' : 'companies';
    requireRow(table, data.subject_id);
    reconcilePack(db, workspaceDir);
    const existing = one('SELECT id, dimensions_json, primary_reasons_json, counter_evidence_json, what_to_verify_next FROM assessments WHERE subject_type=? AND subject_id=? AND is_manual_override=1 LIMIT 1', data.subject_type, data.subject_id);
    const base = one('SELECT dimensions_json, primary_reasons_json, counter_evidence_json, what_to_verify_next FROM assessments WHERE subject_type=? AND subject_id=? ORDER BY evaluated_at DESC LIMIT 1', data.subject_type, data.subject_id);
    const id = upsertRecord(
      db,
      'assessments',
      {
        id: existing?.id ?? `override-${data.subject_type}-${data.subject_id}`,
        subject_type: data.subject_type,
        subject_id: data.subject_id,
        assessment_kind: data.subject_type === 'industry' ? 'industry_macro' : data.subject_type,
        dimensions_json: existing?.dimensions_json ?? base?.dimensions_json ?? '{}',
        score_0_to_100: Math.round(data.score_0_to_100 * 10) / 10,
        coverage_0_to_1: 1,
        missing_dimensions_json: '[]',
        primary_reasons_json: existing?.primary_reasons_json ?? base?.primary_reasons_json ?? '[]',
        counter_evidence_json: existing?.counter_evidence_json ?? base?.counter_evidence_json ?? '[]',
        what_to_verify_next: existing?.what_to_verify_next ?? base?.what_to_verify_next ?? null,
        is_manual_override: 1,
        override_reason: data.override_reason,
        evaluated_at: new Date().toISOString(),
      },
      'operator',
    );
    sync();
    return c.json({ id }, 201);
  });

  app.delete('/api/assessments/override/:type/:id', c => {
    const type = c.req.param('type');
    const subjectId = c.req.param('id');
    reconcilePack(db, workspaceDir);
    db.query('DELETE FROM assessments WHERE subject_type=? AND subject_id=? AND is_manual_override=1').run(type, subjectId);
    recomputeAssessments(db);
    sync();
    return c.json({ cleared: true });
  });

  app.post('/api/workspace/load-example', c => {
    if (profile().is_initialized) return c.json({ error: 'Workspace is already initialized' }, 409);
    const base = join(import.meta.dir, '../../../profiles/example-template');
    const read = (name: string) => JSON.parse(readFileSync(join(base, name), 'utf8'));
    db.transaction(() => {
      upsertRecord(db, 'operator_profile', { ...read('profile.json'), id: 'default', is_initialized: 1 }, 'operator');
      for (const row of read('capabilities.json')) upsertRecord(db, 'operator_capabilities', row, 'operator');
      for (const row of read('offerings.json')) upsertRecord(db, 'commercial_offerings', row, 'operator');
    })();
    sync();
    return c.json(profile());
  });

  app.post('/api/workspace/onboard', async c => {
    if (profile().is_initialized) return c.json({ error: 'Workspace is already initialized' }, 409);
    const data = onboardingInputSchema.parse(await body(c));
    return c.json({ id: runner.trigger('onboardingBootstrap', data) }, 202);
  });

  app.get('/api/evidence/:type/:id', c => {
    const type = c.req.param('type');
    const subjectId = c.req.param('id');
    const claims = all(
      'SELECT claims.* FROM claims JOIN evidence_links ON claims.id=evidence_links.claim_id WHERE evidence_links.subject_type=? AND evidence_links.subject_id=? ORDER BY claims.created_at DESC',
      type,
      subjectId,
    );
    const rawSources = all(
      'SELECT DISTINCT sources.* FROM sources JOIN claims ON claims.source_id=sources.id JOIN evidence_links ON claims.id=evidence_links.claim_id WHERE evidence_links.subject_type=? AND evidence_links.subject_id=?',
      type,
      subjectId,
    );
    return c.json({ claims, sources: withSourceExcerpts(rawSources) });
  });

  app.get('/api/search', c => {
    const q = c.req.query('q')?.trim();
    if (!q) return c.json([]);
    const safe = q
      .split(/\s+/)
      .map(s => `"${s.replace(/"/g, '')}"`)
      .join(' AND ');
    return c.json(all('SELECT * FROM search_fts WHERE search_fts MATCH ? LIMIT 30', safe));
  });

  const inspectBackup = () => {
    const integrity = all('PRAGMA restore_db.integrity_check');
    if (integrity.length !== 1 || Object.values(integrity[0] ?? {})[0] !== 'ok') throw new Error('Backup failed SQLite integrity validation');
    const foreignErrors = all('PRAGMA restore_db.foreign_key_check');
    if (foreignErrors.length) throw new Error('Backup contains invalid foreign-key references');
    const migrations = new Set(['created_by', 'run_id', 'created_at', 'operator_locked', 'operator_locked_fields_json']);
    const addedColumns: Record<string, string[]> = {
      operator_profile: [
        'home_time_zone',
        'geography_mode',
        'target_states_json',
        'target_cities_json',
        'target_buyer_revenue_min_usd',
        'target_buyer_revenue_max_usd',
        'target_buyer_employee_min',
        'target_buyer_employee_max',
        'prefer_owner_led_buyers',
        'allow_cold_outreach',
      ],
      meetings: ['approved_budget_usd'],
      assessments: ['effective_dimensions_json'],
      evidence_links: ['assessment_dimensions_json'],
    };
    const copies: { table: string; names: string[] }[] = [];
    for (const table of canonicalTables) {
      const source = all(`PRAGMA restore_db.table_info("${table}")`) as { name: string; type: string; pk: number }[];
      const target = all(`PRAGMA main.table_info("${table}")`) as { name: string; type: string; pk: number }[];
      if (!source.length) throw new Error(`Backup is missing required table: ${table}`);
      const incoming = new Map(source.map(col => [col.name, col]));
      const expected = new Map(target.map(col => [col.name, col]));
      for (const col of source) {
        const destination = expected.get(col.name);
        if (!destination || col.type.toUpperCase() !== destination.type.toUpperCase() || col.pk !== destination.pk) {
          throw new Error(`Backup has incompatible column: ${table}.${col.name}`);
        }
      }
      for (const col of target) {
        if (!incoming.has(col.name) && !migrations.has(col.name) && !addedColumns[table]?.includes(col.name)) throw new Error(`Backup is missing required column: ${table}.${col.name}`);
      }
      if (!incoming.has('id') || one(`SELECT 1 AS invalid FROM restore_db."${table}" WHERE id IS NULL OR id='' LIMIT 1`)) {
        throw new Error(`Backup contains invalid IDs in ${table}`);
      }
      copies.push({ table, names: source.map(col => col.name) });
    }
    if (!one("SELECT id FROM restore_db.operator_profile WHERE id='default'")) throw new Error('Backup is missing its workspace profile');
    for (const { table, names } of copies) {
      const foreignKeys = all(`PRAGMA main.foreign_key_list("${table}")`) as { table: string; from: string; to: string }[];
      for (const fk of foreignKeys) {
        if (!names.includes(fk.from)) continue;
        const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;
        const bad = one(
          `SELECT 1 AS invalid FROM restore_db.${quote(table)} AS child LEFT JOIN restore_db.${quote(fk.table)} AS parent ON child.${quote(fk.from)}=parent.${quote(fk.to)} WHERE child.${quote(fk.from)} IS NOT NULL AND parent.${quote(fk.to)} IS NULL LIMIT 1`,
        );
        if (bad) throw new Error(`Backup contains invalid references in ${table}.${fk.from}`);
      }
    }
    return copies;
  };

  app.post('/api/backups/restore', async c => {
    if (runner.hasActive()) return c.json({ error: 'Wait for active research runs before restoring a backup' }, 409);
    const { name } = backupRestoreInputSchema.parse(await body(c));
    const path = join(workspaceDir, 'backups', name);
    if (!existsSync(path)) throw new Error('Backup not found');
    db.exec(`ATTACH DATABASE '${path.replace(/'/g, "''")}' AS restore_db`);
    try {
      const copies = inspectBackup();
      db.exec('PRAGMA foreign_keys=OFF');
      try {
        db.transaction(() => {
          reconcilePack(db, workspaceDir);
          for (const table of [...canonicalTables].reverse()) db.exec(`DELETE FROM "${table}"`);
          for (const { table, names } of copies) {
            const fields = names.map(colName => `"${colName.replace(/"/g, '""')}"`).join(',');
            db.exec(`INSERT INTO "${table}" (${fields}) SELECT ${fields} FROM restore_db."${table}"`);
          }
          reconcilePack(db, workspaceDir);
          if (all('PRAGMA main.foreign_key_check').length) throw new Error('Restored backup contains invalid references');
          rebuildSearchIndex(db);
          recomputeAssessments(db);
        })();
      } finally {
        db.exec('PRAGMA foreign_keys=ON');
      }
    } finally {
      db.exec('DETACH DATABASE restore_db');
    }
    sync();
    return c.json({ restored: true });
  });

  app.get('/api/backups', c => {
    const dir = join(workspaceDir, 'backups');
    if (!existsSync(dir)) return c.json([]);
    const files = readdirSync(dir)
      .filter(f => /^backup-\d+\.sqlite$/.test(f))
      .sort()
      .reverse()
      .map(name => {
        const stat = statSync(join(dir, name));
        return { name, size_bytes: stat.size, created_at: stat.mtime.toISOString() };
      });
    return c.json(files);
  });

  app.post('/api/backups/export', c => {
    const dir = join(workspaceDir, 'backups');
    mkdirSync(dir, { recursive: true });
    const name = `backup-${Date.now()}.sqlite`;
    const path = join(dir, name);
    db.exec(`VACUUM INTO '${path.replace(/'/g, "''")}'`);
    return c.json({ path, name });
  });
}
