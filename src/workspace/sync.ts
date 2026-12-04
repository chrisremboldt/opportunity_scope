import type { Database } from 'bun:sqlite';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { canonicalTables } from '../db/schema';
import { listFollowUps } from '../db/followups';
import { rebuildSearchIndex, type Row } from '../db/upsert';
import { workspaceDate } from '../shared/dates';
import { cashLedger, companyMarketAssessmentsSql, companyRankSql } from '../shared/scoring';
import { ensureWorkspaceDirs } from './resolver';
import { writePack } from './packLoader';
import { reconcilePack, recordPackBaseline } from './packReconcile';

const rows = (db: Database, table: string): Row[] => db.query(`SELECT * FROM "${table}" ORDER BY id`).all() as Row[];
const parseJson = (value: unknown): unknown => {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};
const parseList = (value: unknown): string[] => {
  const parsed = parseJson(value);
  return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : [];
};

function packRow(row: Row, retainId = false): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if ((!retainId && k === 'id') || ['is_initialized', 'updated_at', 'operator_locked', 'operator_locked_fields_json', 'operator_thesis_md', 'created_by', 'run_id', 'created_at'].includes(k)) continue;
    const key = k.endsWith('_json') ? k.slice(0, -5) : k;
    out[key] = k.endsWith('_json') ? parseJson(v) : ['auto_git_sync', 'prefer_owner_led_buyers', 'allow_cold_outreach', 'solo_deliverable'].includes(k) ? Boolean(v) : v;
  }
  return out;
}

export function exportWorkspaceState(db: Database, workspaceDir: string): void {
  ensureWorkspaceDirs(workspaceDir);
  // Import externally edited pack fields before writing, so exports cannot silently erase them.
  reconcilePack(db, workspaceDir);
  for (const table of canonicalTables) {
    const tableRows = rows(db, table);
    writeFileSync(join(workspaceDir, 'state', `${table}.jsonl`), tableRows.map(row => JSON.stringify(row)).join('\n') + (tableRows.length ? '\n' : ''));
  }

  const profile = db.query("SELECT * FROM operator_profile WHERE id='default'").get() as Row | null;
  if (profile && profile.is_initialized) {
    writePack(workspaceDir, 'profile.json', packRow(profile));
    const thesisPath = join(workspaceDir, 'pack', 'operator_thesis.md');
    if (typeof profile.operator_thesis_md === 'string' && (profile.operator_thesis_md || existsSync(thesisPath))) {
      writeFileSync(thesisPath, profile.operator_thesis_md);
    }
    writePack(workspaceDir, 'capabilities.json', rows(db, 'operator_capabilities').map(row => packRow(row, true)));
    writePack(workspaceDir, 'offerings.json', rows(db, 'commercial_offerings').map(row => packRow(row, true)));
  }

  const rankedPursuits = db
    .query(`
      SELECT c.*, a.score_0_to_100, a.coverage_0_to_1, a.what_to_verify_next
      FROM companies c
      LEFT JOIN assessments a ON a.id = (
        SELECT id FROM assessments WHERE subject_type='company_handshake' AND subject_id=c.id
        ORDER BY is_manual_override DESC, evaluated_at DESC, id DESC LIMIT 1
      )
      ${companyMarketAssessmentsSql}
      WHERE coalesce(c.operator_status, 'target') != 'dismissed'
      ORDER BY CASE WHEN c.operator_status IN ('pinned','active_pursuit') THEN 0 ELSE 1 END,
               ${companyRankSql} DESC, c.name
      LIMIT 15
    `)
    .all() as Row[];

  const dossierPursuits = db.query("SELECT * FROM companies WHERE operator_status IN ('pinned','active_pursuit') ORDER BY name").all() as Row[];
  const events = db.query('SELECT * FROM events WHERE start_at >= ? ORDER BY start_at LIMIT 20').all(new Date().toISOString()) as Row[];
  const followUps = listFollowUps(db).slice(0, 20);
  const finEvents = db.query('SELECT event_type, amount_usd FROM financial_events').all() as { event_type: string; amount_usd: number }[];
  const ledger = cashLedger(finEvents, Number(profile?.spendable_bd_budget_usd ?? 0));

  const region = String(profile?.home_region_label ?? profile?.home_city ?? 'Local Market');
  const markdown = [
    `# Today — ${region}`,
    '',
    `Cash collected: $${ledger.cash_collected_usd.toLocaleString()} · Net contribution: $${ledger.net_collected_contribution_usd.toLocaleString()} · Spendable BD budget: $${ledger.spendable_bd_budget_usd.toLocaleString()}`,
    '',
    '## Pursuits',
    ...(rankedPursuits.length
      ? rankedPursuits.map(x => {
          const scoreLabel = x.score_0_to_100 != null ? ` [${Math.round(Number(x.score_0_to_100))} · ${Math.round(Number(x.coverage_0_to_1 ?? 0) * 100)}% cov]` : ' [Needs signal]';
          const loc = [x.city, x.state].filter(Boolean).join(', ');
          return `- **${x.name}**${loc ? ` (${loc})` : ''}${scoreLabel} — ${x.why_now_summary ?? 'Needs research'}${x.what_to_verify_next ? ` | *Verify next:* ${x.what_to_verify_next}` : ''}`;
        })
      : ['- No active pursuits yet.']),
    '',
    '## Upcoming events',
    ...(events.length ? events.map(x => `- ${workspaceDate(x.start_at, profile?.home_time_zone) ?? 'Date unverified'}: **${x.title}**${x.city ? ` (${x.city})` : ''}`) : ['- No upcoming verified events.']),
    '',
    '## Follow-ups',
    ...(followUps.length
      ? followUps.map(x => `- ${x.next_action_due_at ? `${x.next_action_due_at.slice(0, 10)} · ` : ''}${x.company_name ? `**${x.company_name}** · ` : ''}${x.title ? `${x.title} · ` : ''}${x.next_action}`)
      : ['- No open follow-ups.']),
    '',
  ].join('\n');
  writeFileSync(join(workspaceDir, 'briefs', 'TODAY.md'), markdown);

  const pursuitDir = join(workspaceDir, 'briefs', 'pursuits');
  const desired = new Set<string>();
  for (const p of dossierPursuits) {
    const slug = String(p.name ?? p.id).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || String(p.id);
    const file = `${slug}-${String(p.id).slice(0, 8)}.md`;
    desired.add(file);
    const assessment = db
      .query("SELECT * FROM assessments WHERE subject_type='company_handshake' AND subject_id=? ORDER BY is_manual_override DESC, evaluated_at DESC LIMIT 1")
      .get(String(p.id)) as Row | null;
    const people = db.query('SELECT * FROM people WHERE company_id=? ORDER BY full_name').all(String(p.id)) as Row[];
    const opps = db.query('SELECT * FROM opportunities WHERE company_id=? ORDER BY title').all(String(p.id)) as Row[];
    const paths = db
      .query('SELECT r.*, pe.full_name FROM relationships r JOIN people pe ON pe.id=r.to_person_id WHERE pe.company_id=?')
      .all(String(p.id)) as Row[];
    const sources = db
      .query("SELECT DISTINCT s.title, s.url FROM sources s JOIN claims c ON c.source_id=s.id JOIN evidence_links e ON e.claim_id=c.id WHERE e.subject_type='company' AND e.subject_id=?")
      .all(String(p.id)) as Row[];
    const growthSignals = parseList(p.growth_signals_json);
    const counterList = parseList(assessment?.counter_evidence_json);

    writeFileSync(
      join(pursuitDir, file),
      [
        '<!-- Generated by Opportunity Scope -->',
        `# ${p.name}`,
        '',
        `- **Location:** ${[p.city, p.state].filter(Boolean).join(', ') || 'Unverified'}${p.geographic_tier != null ? ` (Tier ${p.geographic_tier})` : ''}`,
        `- **Buying authority:** ${String(p.facility_role ?? 'unknown').replaceAll('_', ' ')} (${String(p.local_purchasing_authority ?? 'unknown')})`,
        `- **Handshake score:** ${assessment?.score_0_to_100 != null ? `${Math.round(Number(assessment.score_0_to_100))}/100 (${Math.round(Number(assessment.coverage_0_to_1 ?? 0) * 100)}% coverage)` : 'Needs signal'}`,
        '',
        '## Why now',
        String(p.why_now_summary ?? 'Unverified'),
        ...(assessment?.what_to_verify_next ? ['', '## What to verify next', String(assessment.what_to_verify_next)] : []),
        ...(growthSignals.length ? ['', '## Supporting signals', ...growthSignals.map(s => `- ${s}`)] : []),
        ...(p.disconfirming_notes || counterList.length
          ? ['', '## Counter-evidence & caution', ...(p.disconfirming_notes ? [`- ${p.disconfirming_notes}`] : []), ...counterList.map(c => `- ${c}`)]
          : []),
        '',
        '## People',
        ...(people.length ? people.map(x => `- **${x.full_name}** — ${x.role_title ?? 'Role unverified'}`) : ['- None recorded']),
        ...(paths.length ? ['', '## Relationship paths', ...paths.map(x => `- ${x.full_name}: ${x.relationship_strength} (${x.path_status})`)] : []),
        '',
        '## Opportunities',
        ...(opps.length ? opps.map(x => `- **${x.title}** [${x.stage ?? 'target_identified'} / ${x.validation_level ?? 'hypothesis'}]: ${x.problem_statement ?? ''}${x.next_action ? ` — *Next:* ${x.next_action}` : ''}`) : ['- None recorded']),
        '',
        '## Operator notes',
        String(p.operator_notes ?? ''),
        ...(sources.length ? ['', '## Sources', ...sources.map(s => `- [${s.title ?? s.url}](${s.url ?? ''})`)] : []),
        '',
      ].join('\n'),
    );
  }
  // Briefs are generated; remove only files generated in a previous export, tracked by a manifest outside Git.
  const manifest = join(workspaceDir, 'runs', 'brief-manifest.json');
  const previouslyGenerated = new Set<string>();
  if (existsSync(manifest)) for (const file of JSON.parse(readFileSync(manifest, 'utf8')) as string[]) previouslyGenerated.add(file);
  for (const file of readdirSync(pursuitDir)) {
    if (/^[a-z0-9-]+\.md$/.test(file) && readFileSync(join(pursuitDir, file), 'utf8').startsWith('<!-- Generated by Opportunity Scope -->')) {
      previouslyGenerated.add(file);
    }
  }
  for (const file of previouslyGenerated) {
    if (!desired.has(file) && /^[a-z0-9-]+\.md$/.test(file)) {
      const path = join(pursuitDir, file);
      if (existsSync(path)) unlinkSync(path);
    }
  }
  writeFileSync(manifest, JSON.stringify([...desired]));
  recordPackBaseline(workspaceDir);
}

export function hydrateWorkspaceState(db: Database, workspaceDir: string): boolean {
  const dir = join(workspaceDir, 'state');
  if (!existsSync(dir)) return false;
  const files = readdirSync(dir).filter(f => f.endsWith('.jsonl') && canonicalTables.includes(f.slice(0, -6)));
  if (!files.some(f => readFileSync(join(dir, f), 'utf8').trim())) return false;
  db.exec('PRAGMA foreign_keys=OFF');
  try {
    db.transaction(() => {
      for (const f of files) {
        const table = f.slice(0, -6);
        const columns = new Set((db.query(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map(x => x.name));
        for (const line of readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean)) {
          const row = JSON.parse(line) as Row;
          const keys = Object.keys(row).filter(k => columns.has(k));
          db.query(`INSERT OR REPLACE INTO "${table}" (${keys.map(k => `"${k}"`).join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(
            ...keys.map(k => row[k] as string | number | null),
          );
        }
      }
      if (!db.query("SELECT id FROM operator_profile WHERE id='default'").get()) throw new Error('Workspace state is missing its operator profile');
      const violations = db.query('PRAGMA foreign_key_check').all() as { table: string; parent: string }[];
      if (violations.length) throw new Error(`Workspace state contains invalid references: ${violations[0]!.table} -> ${violations[0]!.parent}`);
      rebuildSearchIndex(db);
    })();
  } finally {
    db.exec('PRAGMA foreign_keys=ON');
  }
  return true;
}

export function gitWorkspaceStatus(workspaceDir: string) {
  if (!existsSync(join(workspaceDir, '.git'))) return { isGitRepo: false, dirtyFiles: [], branch: null, remoteUrl: null };
  const run = (args: string[]) => execFileSync('git', args, { cwd: workspaceDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  let remoteUrl: string | null = null;
  try {
    remoteUrl = run(['remote', 'get-url', 'origin']);
  } catch {
    /* no remote configured */
  }
  return { isGitRepo: true, dirtyFiles: run(['status', '--porcelain']).split('\n').filter(Boolean), branch: run(['branch', '--show-current']), remoteUrl };
}

export async function gitSync(workspaceDir: string, summary = 'workspace update', push = false) {
  const status = gitWorkspaceStatus(workspaceDir);
  if (!status.isGitRepo) throw new Error('Workspace is not a Git repository');
  const run = (args: string[]) => execFileSync('git', args, { cwd: workspaceDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const paths = ['.gitignore', 'pack', 'state', 'briefs', 'excerpts'].filter(p => existsSync(join(workspaceDir, p)));
  if (paths.length) run(['add', '--', ...paths]);
  // A workspace may contain unrelated pre-staged work. Scope both the check and commit.
  let committed = false;
  if (paths.length) {
    const changed = run(['diff', '--cached', '--name-only', '-z', '--', ...paths]).split('\0').filter(Boolean);
    if (changed.length) {
      run(['commit', '--only', '-m', `sync: ${summary}`, '--', ...changed]);
      committed = true;
    }
  }
  if (push && status.remoteUrl) {
    if (!status.branch) throw new Error('Check out a workspace branch before pushing.');
    try {
      await promisify(execFile)('git', ['push', 'origin', `HEAD:refs/heads/${status.branch}`], {
        cwd: workspaceDir, timeout: 30_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      });
    } catch {
      throw new Error('Git push to origin failed. Check your credentials, branch upstream, and remote status.');
    }
  }
  return { ...gitWorkspaceStatus(workspaceDir), committed, pushed: push && !!status.remoteUrl };
}
