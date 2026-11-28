import type { Hono } from 'hono';
import { listFollowUps } from '../../db/followups';
import type { RouteContext } from './context';

export function registerBriefingRoutes(app: Hono, ctx: RouteContext) {
  const { db, all, profile, companyScores, withEventDates } = ctx;

  app.get('/api/briefing/today', c => {
    let threshold = 0.4;
    try {
      const w = JSON.parse(String(profile().scoring_weights_json || '{}'));
      if (typeof w.min_coverage_threshold === 'number') threshold = w.min_coverage_threshold;
    } catch {
      /* fallback to default threshold */
    }
    const includeLow = c.req.query('lowCoverage') === '1';
    return c.json({
      pursuits: companyScores(false).filter(
        row => includeLow || (typeof row.coverage_0_to_1 === 'number' && row.coverage_0_to_1 >= threshold && row.score_0_to_100 != null),
      ),
      events: withEventDates(all('SELECT e.*, o.name AS org_name FROM events e LEFT JOIN networking_orgs o ON o.id=e.org_id WHERE e.start_at>=? ORDER BY e.start_at LIMIT 10', new Date().toISOString())),
      signals: all(`
        SELECT cl.*, el.subject_type, el.subject_id FROM claims cl
        JOIN sources s ON s.id=cl.source_id
        JOIN evidence_links el ON el.id=(
          SELECT e.id FROM evidence_links e
          WHERE e.claim_id=cl.id AND e.subject_type IN ('company','opportunity','buyer_segment','industry','value_chain_node')
          ORDER BY CASE e.subject_type WHEN 'opportunity' THEN 0 WHEN 'company' THEN 1 ELSE 2 END, e.id LIMIT 1
        )
        WHERE cl.status='current' AND s.source_category!='event_page'
          AND cl.claim_type IN ('customer_confirmed','commercial_outcome','observed_fact','calculated','company_disclosure')
          AND (s.source_category IN ('operator_note','operator_interview') OR
            julianday(s.retrieved_at) + coalesce(s.freshness_days, 90) >= julianday('now'))
        ORDER BY CASE WHEN cl.claim_type IN ('customer_confirmed','commercial_outcome') THEN 0
                      WHEN el.subject_type IN ('opportunity','company') THEN 1 ELSE 2 END,
                 CASE WHEN cl.polarity='contradicting' THEN 0 ELSE 1 END, cl.created_at DESC, cl.id
        LIMIT 10
      `),
      followups: listFollowUps(db),
    });
  });
}
