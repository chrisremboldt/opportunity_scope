import type { Database } from 'bun:sqlite';

export function listFollowUps(db: Database) {
  return db.query(`
    SELECT o.id AS id, o.company_id, c.name AS company_name, o.title, o.next_action, o.next_action_due_at AS next_action_due_at, o.updated_at AS updated_at
    FROM opportunities o LEFT JOIN companies c ON c.id=o.company_id
    WHERE o.next_action IS NOT NULL AND coalesce(o.stage,'target_identified') NOT IN ('delivered','rejected')
    UNION ALL
    SELECT m.id, m.company_id, c.name, NULL, m.follow_up_action, m.follow_up_due_at, m.occurred_at
    FROM meetings m LEFT JOIN companies c ON c.id=m.company_id
    WHERE m.follow_up_action IS NOT NULL
    ORDER BY next_action_due_at NULLS LAST, updated_at DESC, id
  `).all() as { id: string; company_id: string | null; company_name: string | null; title: string | null; next_action: string; next_action_due_at: string | null }[];
}
