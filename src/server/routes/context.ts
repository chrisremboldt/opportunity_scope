import type { Database } from 'bun:sqlite';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { workspaceDate } from '../../shared/dates';
import { upsertRecord } from '../../db/upsert';
import { recomputeAssessments, companyMarketAssessmentsSql, companyRankSql } from '../../shared/scoring';
import { reconcilePack } from '../../workspace/packReconcile';
import { exportWorkspaceState } from '../../workspace/sync';
import type { createRunner } from '../../codex/runner';

export type Row = Record<string, unknown>;
export type Runner = ReturnType<typeof createRunner>;

export interface RouteContext {
  db: Database;
  workspaceDir: string;
  runner: Runner;
  all: (sql: string, ...args: unknown[]) => Row[];
  one: (sql: string, ...args: unknown[]) => Row | null;
  profile: () => Row;
  sync: () => void;
  requireRow: (table: string, id: string) => void;
  body: (c: { req: { json: () => Promise<unknown> } }) => Promise<Row>;
  save: (table: string, data: Row) => string;
  companyScores: (includeDismissed?: boolean) => Row[];
  withEventDates: (events: Row[]) => Row[];
  withSourceExcerpts: (sources: Row[]) => Row[];
}

export function buildRouteContext(db: Database, workspaceDir: string, runner: Runner): RouteContext {
  const all = (sql: string, ...args: unknown[]): Row[] => db.query(sql).all(...(args as never[])) as Row[];
  const one = (sql: string, ...args: unknown[]): Row | null => (db.query(sql).get(...(args as never[])) as Row | null) ?? null;
  const profile = () => one("SELECT * FROM operator_profile WHERE id='default'") ?? {};
  const sync = () => exportWorkspaceState(db, workspaceDir);
  const requireRow = (table: string, id: string) => {
    if (!one(`SELECT id FROM "${table}" WHERE id=?`, id)) throw new Error('Record not found');
  };
  const body = async (c: { req: { json: () => Promise<unknown> } }): Promise<Row> => z.record(z.string(), z.unknown()).parse(await c.req.json());
  const save = (table: string, data: Row) => {
    reconcilePack(db, workspaceDir);
    const id = upsertRecord(db, table, data, 'operator');
    recomputeAssessments(db);
    sync();
    return id;
  };

  const companyScores = (includeDismissed = false) =>
    all(`
      SELECT c.*, a.score_0_to_100, a.coverage_0_to_1, a.is_manual_override, a.override_reason, a.what_to_verify_next,
        (SELECT name FROM industries i WHERE i.id=c.industry_id) AS industry_name,
        (SELECT name FROM buyer_segments bs WHERE bs.id=c.buyer_segment_id) AS buyer_segment_name,
        (SELECT full_name FROM people p WHERE p.company_id=c.id ORDER BY CASE p.purchasing_authority WHEN 'confirmed' THEN 0 WHEN 'likely' THEN 1 ELSE 2 END, p.full_name LIMIT 1) AS primary_person_name,
        (SELECT role_title FROM people p WHERE p.company_id=c.id ORDER BY CASE p.purchasing_authority WHEN 'confirmed' THEN 0 WHEN 'likely' THEN 1 ELSE 2 END, p.full_name LIMIT 1) AS primary_person_role,
        (SELECT title FROM opportunities o WHERE o.company_id=c.id AND coalesce(o.stage,'target_identified') != 'rejected' ORDER BY o.updated_at DESC LIMIT 1) AS primary_opportunity_title,
        (SELECT stage FROM opportunities o WHERE o.company_id=c.id AND coalesce(o.stage,'target_identified') != 'rejected' ORDER BY o.updated_at DESC LIMIT 1) AS primary_opportunity_stage,
        (SELECT next_action FROM opportunities o WHERE o.company_id=c.id AND coalesce(o.stage,'target_identified') != 'rejected' ORDER BY o.updated_at DESC LIMIT 1) AS next_action,
        (SELECT best_access_route FROM opportunities o WHERE o.company_id=c.id AND coalesce(o.stage,'target_identified') != 'rejected' ORDER BY o.updated_at DESC LIMIT 1) AS best_access_route
      FROM companies c
      LEFT JOIN assessments a ON a.id=(
        SELECT id FROM assessments WHERE subject_type='company_handshake' AND subject_id=c.id
        ORDER BY is_manual_override DESC, evaluated_at DESC, id DESC LIMIT 1
      )
      ${companyMarketAssessmentsSql}
      ${includeDismissed ? '' : "WHERE coalesce(c.operator_status,'target') != 'dismissed'"}
      ORDER BY ${companyRankSql} DESC, c.name, c.id
    `);

  const withEventDates = (events: Row[]) => {
    const zone = profile().home_time_zone;
    return events.map(event => ({ ...event, local_date: workspaceDate(event.start_at, zone) }));
  };

  const excerptsRoot = resolve(join(workspaceDir, 'excerpts'));
  const withSourceExcerpts = (sources: Row[]): Row[] =>
    sources.map(src => {
      const rel = typeof src.excerpt_path === 'string' && src.excerpt_path ? src.excerpt_path : null;
      if (!rel) return { ...src, excerpt_text: null };
      const fullPath = resolve(join(workspaceDir, rel));
      if (!fullPath.startsWith(`${excerptsRoot}/`) || !existsSync(fullPath)) return { ...src, excerpt_text: null };
      try {
        return { ...src, excerpt_text: readFileSync(fullPath, 'utf8') };
      } catch {
        return { ...src, excerpt_text: null };
      }
    });

  return { db, workspaceDir, runner, all, one, profile, sync, requireRow, body, save, companyScores, withEventDates, withSourceExcerpts };
}
