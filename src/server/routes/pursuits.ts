import type { Hono } from 'hono';
import { parseOperatorMutation } from '../../shared/schemas';
import type { RouteContext } from './context';

export function registerPursuitRoutes(app: Hono, ctx: RouteContext) {
  const { all, one, requireRow, body, save, companyScores, withEventDates, withSourceExcerpts } = ctx;

  app.get('/api/pursuits', c => {
    const statusFilter = c.req.query('status');
    const tierFilter = c.req.query('tier');
    const authorityFilter = c.req.query('authority');
    const industryFilter = c.req.query('industry_id');
    const stageFilter = c.req.query('stage');
    const minCoverage = c.req.query('min_coverage');

    let list = companyScores(statusFilter === 'dismissed' || statusFilter === 'all');
    if (statusFilter && statusFilter !== 'all') list = list.filter(row => (row.operator_status ?? 'target') === statusFilter);
    if (tierFilter) list = list.filter(row => Number(row.geographic_tier) === Number(tierFilter));
    if (authorityFilter === 'local') list = list.filter(row => row.facility_role === 'hq' || row.facility_role === 'regional_office_with_authority' || row.local_purchasing_authority === 'confirmed' || row.local_purchasing_authority === 'likely');
    if (authorityFilter === 'branch') list = list.filter(row => row.facility_role === 'branch_no_authority' || row.local_purchasing_authority === 'unlikely');
    if (industryFilter) list = list.filter(row => row.industry_id === industryFilter);
    if (stageFilter) list = list.filter(row => row.primary_opportunity_stage === stageFilter);
    if (minCoverage != null && minCoverage !== '') {
      const min = Number(minCoverage);
      if (Number.isFinite(min)) list = list.filter(row => typeof row.coverage_0_to_1 === 'number' && row.coverage_0_to_1 >= min);
    }
    return c.json(list);
  });

  app.post('/api/pursuits', async c => c.json({ id: save('companies', parseOperatorMutation('companies', await body(c))) }, 201));

  app.patch('/api/pursuits/:id', async c => {
    requireRow('companies', c.req.param('id'));
    return c.json({ id: save('companies', { ...parseOperatorMutation('companies', await body(c), { partial: true }), id: c.req.param('id') }) });
  });

  app.get('/api/pursuits/:id/dossier', c => {
    const id = c.req.param('id');
    const now = new Date().toISOString();
    const company = companyScores(true).find(row => row.id === id) ?? one('SELECT * FROM companies WHERE id=?', id);
    if (!company) return c.json({ error: 'Pursuit not found' }, 404);
    const claims = all(
      "SELECT claims.* FROM claims JOIN evidence_links ON evidence_links.claim_id=claims.id WHERE evidence_links.subject_type='company' AND evidence_links.subject_id=? ORDER BY claims.created_at DESC",
      id,
    );
    const rawSources = all(
      'SELECT DISTINCT sources.* FROM sources WHERE id IN (SELECT source_id FROM claims JOIN evidence_links ON claims.id=evidence_links.claim_id WHERE evidence_links.subject_id=?)',
      id,
    );
    const relationships = all(
      `SELECT r.*, target_p.full_name AS target_person_name, from_p.full_name AS connector_person_name
       FROM relationships r
       JOIN people target_p ON r.to_person_id = target_p.id
       LEFT JOIN people from_p ON r.from_person_id = from_p.id
       WHERE target_p.company_id = ?`,
      id,
    );
    return c.json({
      company,
      assessments: all("SELECT * FROM assessments WHERE subject_type='company_handshake' AND subject_id=? ORDER BY is_manual_override DESC, evaluated_at DESC", id),
      relationships,
      people: all('SELECT * FROM people WHERE company_id=? ORDER BY full_name', id),
      all_network_people: all('SELECT p.id, p.full_name, p.role_title, p.is_private_contact, c.name AS company_name FROM people p LEFT JOIN companies c ON c.id=p.company_id ORDER BY p.is_private_contact DESC, p.full_name'),
      offerings: all('SELECT id, name, typical_price_min_usd, typical_price_max_usd FROM commercial_offerings ORDER BY typical_price_min_usd, name'),
      opportunities: all('SELECT * FROM opportunities WHERE company_id=? ORDER BY updated_at DESC', id),
      meetings: all('SELECT * FROM meetings WHERE company_id=? ORDER BY occurred_at DESC', id),
      financial_events: all('SELECT * FROM financial_events WHERE company_id=? ORDER BY occurred_at DESC', id),
      events: withEventDates(all('SELECT * FROM events WHERE related_company_ids_json LIKE ? AND start_at>=? ORDER BY start_at', `%${id}%`, now)),
      claims,
      sources: withSourceExcerpts(rawSources),
    });
  });
}
