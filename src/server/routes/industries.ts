import type { Hono } from 'hono';
import { industryResearchColumns, withIndustryResearch } from '../../db/industryResearch';
import { fetchCensusCbp, persistCensusComparison } from '../../ingest/censusCbp';
import { censusInputSchema, parseOperatorMutation } from '../../shared/schemas';
import type { RouteContext } from './context';

export function registerIndustryRoutes(app: Hono, ctx: RouteContext) {
  const { db, runner, all, one, profile, sync, requireRow, body, save } = ctx;

  app.get('/api/industries', c => {
    const includeDismissed = c.req.query('include_dismissed') === '1' || c.req.query('include_dismissed') === 'true';
    const sql = `
      SELECT i.*, a.score_0_to_100, a.coverage_0_to_1, a.is_manual_override, a.override_reason,
        ${industryResearchColumns}
      FROM industries i
      LEFT JOIN assessments a ON a.id=(
        SELECT id FROM assessments WHERE subject_type='industry' AND subject_id=i.id
        ORDER BY is_manual_override DESC, evaluated_at DESC, id DESC LIMIT 1
      )
      ${includeDismissed ? '' : "WHERE coalesce(i.operator_status,'active') != 'dismissed'"}
      ORDER BY i.name
    `;
    return c.json(all(sql).map(industry => withIndustryResearch(industry, runner.industryResearchActivity(String(industry.id)))));
  });

  app.post('/api/industries/ingest-census', async c => {
    const data = censusInputSchema.parse(await body(c));
    const cbsa = String(profile().cbsa_code || '');
    if (!cbsa) throw new Error('Configure a CBSA code first');
    const comparison = await fetchCensusCbp(cbsa, data.naics);
    if (data.industry_id) {
      const industryId = data.industry_id;
      db.transaction(() => persistCensusComparison(db, comparison, industryId))();
      sync();
    }
    return c.json(comparison);
  });

  app.get('/api/industries/:id', c => {
    const id = c.req.param('id');
    const industry = one(`SELECT i.*, ${industryResearchColumns} FROM industries i WHERE i.id=?`, id);
    return c.json({
      industry: industry ? withIndustryResearch(industry, runner.industryResearchActivity(id)) : null,
      assessments: all("SELECT * FROM assessments WHERE subject_type='industry' AND subject_id=? ORDER BY is_manual_override DESC, evaluated_at DESC", id),
      value_chain_nodes: all('SELECT * FROM value_chain_nodes WHERE industry_id=? ORDER BY position_order', id),
      buyer_segments: all(
        `SELECT bs.*, a.score_0_to_100, a.coverage_0_to_1
         FROM buyer_segments bs
         LEFT JOIN assessments a ON a.id=(
           SELECT id FROM assessments WHERE subject_type='buyer_segment' AND subject_id=bs.id
           ORDER BY is_manual_override DESC, evaluated_at DESC, id DESC LIMIT 1
         )
         WHERE bs.industry_id=? ORDER BY bs.name`,
        id,
      ),
    });
  });

  app.patch('/api/industries/:id', async c => {
    requireRow('industries', c.req.param('id'));
    return c.json({ id: save('industries', { ...parseOperatorMutation('industries', await body(c), { partial: true }), id: c.req.param('id') }) });
  });
}
