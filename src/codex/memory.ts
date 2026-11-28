import type { Database } from 'bun:sqlite';
export function buildAdaptiveMemoryPromptBlock(db:Database):string {
  const companies=db.query("SELECT name,operator_status,dismissal_reason FROM companies WHERE operator_status IN ('pinned','active_pursuit','dismissed') ORDER BY name").all();
  const industries=db.query("SELECT name,operator_status,dismissal_reason FROM industries WHERE operator_status='dismissed' ORDER BY name").all();
  const opportunities=db.query("SELECT title,stage,validation_level,rejection_reason FROM opportunities WHERE stage IN ('signed','rejected') OR validation_level IN ('customer_confirmed','budget_confirmed','paid_contract') ORDER BY title").all();
  const conversations=db.query(`
    SELECT c.name AS company, i.name AS industry, bs.name AS buyer_segment, m.occurred_at,
      json_array_length(CASE WHEN json_valid(m.confirmed_pains_json) THEN m.confirmed_pains_json ELSE '[]' END) AS confirmed_pain_count,
      m.approved_budget_usd IS NOT NULL AS budget_approved, m.person_id IS NOT NULL AS direct_contact
    FROM meetings m JOIN companies c ON c.id=m.company_id
    LEFT JOIN industries i ON i.id=c.industry_id LEFT JOIN buyer_segments bs ON bs.id=c.buyer_segment_id
    WHERE m.created_by='operator' AND (m.confirmed_pains_json IS NOT NULL OR m.approved_budget_usd IS NOT NULL OR m.person_id IS NOT NULL)
    ORDER BY m.occurred_at DESC LIMIT 12
  `).all();
  return `<adaptive_memory>\n${JSON.stringify({companies,industries,opportunities,conversations},null,2)}\n</adaptive_memory>`;
}
