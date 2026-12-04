import type { Database } from 'bun:sqlite';
import { buildAdaptiveMemoryPromptBlock } from './memory';
import { companyMarketAssessmentsSql, companyRankSql } from '../shared/scoring';

export interface PromptFocus {
  subject_type?: 'company' | 'industry';
  subject_id?: string;
}

interface PromptOptions {
  includeThesis?: boolean;
  includeBuyerPriorities?: boolean;
  macroIndustryNames?: readonly string[];
}

export function buildPromptContext(db: Database, focus?: PromptFocus, options: PromptOptions = {}): string {
  const profile = (db.query("SELECT * FROM operator_profile WHERE id='default'").get() ?? {}) as Record<string, unknown>;
  const geography = Object.fromEntries(
    Object.entries(profile).filter(([key]) => /^(geography_mode|target_states_json|target_cities_json|home_|origin_zip|cbsa_code|tier[123]_)/.test(key)),
  );
  const operator = Object.fromEntries(Object.entries(profile).filter(([key]) => !Object.hasOwn(geography, key)));
  const capabilities = db.query('SELECT * FROM operator_capabilities ORDER BY name').all();
  const offerings = db.query('SELECT * FROM commercial_offerings ORDER BY name').all();
  const industryNames = options.macroIndustryNames ? new Set(options.macroIndustryNames) : null;
  const seededIndustries = (db.query(`
    SELECT name, research_depth FROM industries WHERE coalesce(operator_status,'active') != 'dismissed' ORDER BY name
  `).all() as { name: string; research_depth: string | null }[]).filter(row => !industryNames || industryNames.has(row.name));
  const priorities = options.includeBuyerPriorities ? {
    industry_priorities: db.query(`
      SELECT i.name, a.score_0_to_100 AS score, a.coverage_0_to_1 AS coverage, i.demand_durability,
             substr(i.summary_thesis,1,350) AS summary_thesis, substr(i.counter_thesis,1,350) AS counter_thesis
      FROM industries i JOIN assessments a ON a.id=(
        SELECT id FROM assessments WHERE subject_type='industry' AND subject_id=i.id
        ORDER BY is_manual_override DESC, evaluated_at DESC, id DESC LIMIT 1
      )
      WHERE coalesce(i.operator_status,'active')!='dismissed' AND a.score_0_to_100 IS NOT NULL
      ORDER BY a.score_0_to_100 * (0.5 + 0.5 * a.coverage_0_to_1) DESC, i.name LIMIT 12
    `).all(),
    buyer_segment_priorities: db.query(`
      SELECT s.name, i.name AS industry_name, a.score_0_to_100 AS score, a.coverage_0_to_1 AS coverage,
             s.typical_revenue_range, s.procurement_friction, substr(s.growth_stress_summary,1,350) AS growth_stress_summary
      FROM buyer_segments s JOIN industries i ON i.id=s.industry_id
      LEFT JOIN assessments a ON a.id=(
        SELECT id FROM assessments WHERE subject_type='buyer_segment' AND subject_id=s.id
        ORDER BY is_manual_override DESC, evaluated_at DESC, id DESC LIMIT 1
      )
      WHERE coalesce(i.operator_status,'active')!='dismissed' AND coalesce(s.procurement_friction,'unknown')!='high_enterprise_rfp'
      ORDER BY a.score_0_to_100 * (0.5 + 0.5 * a.coverage_0_to_1) DESC, s.name LIMIT 12
    `).all(),
  } : {};
  const activePursuits = options.includeThesis === false ? [] : db.query(`
    SELECT c.id, c.name, c.city, c.state, c.geographic_tier, c.facility_role, c.local_purchasing_authority,
           c.operator_status, c.why_now_summary, c.disconfirming_notes, a.score_0_to_100 AS handshake_score, a.coverage_0_to_1 AS coverage
    FROM companies c
    LEFT JOIN assessments a ON a.id = (
      SELECT id FROM assessments WHERE subject_type='company_handshake' AND subject_id=c.id
      ORDER BY is_manual_override DESC, evaluated_at DESC, id DESC LIMIT 1
    )
    ${companyMarketAssessmentsSql}
    WHERE coalesce(c.operator_status, 'target') != 'dismissed'
    ORDER BY ${companyRankSql} DESC, c.name
    LIMIT 20
  `).all();
  const upcomingEvents = options.includeThesis === false ? [] : db.query('SELECT title, start_at, city, state, expected_buyer_roles FROM events WHERE start_at >= ? ORDER BY start_at LIMIT 10').all(new Date().toISOString());

  let focusBlock = '';
  if (focus?.subject_type === 'company' && focus.subject_id) {
    const company = db.query('SELECT * FROM companies WHERE id=?').get(focus.subject_id);
    if (company) {
      const people = db.query('SELECT full_name, role_title, purchasing_authority FROM people WHERE company_id=?').all(focus.subject_id);
      const opportunities = db.query('SELECT title, problem_statement, validation_level, stage, next_action, credible_angle_for_operator FROM opportunities WHERE company_id=?').all(focus.subject_id);
      const assessments = db.query("SELECT score_0_to_100, coverage_0_to_1, primary_reasons_json, counter_evidence_json, what_to_verify_next FROM assessments WHERE subject_type='company_handshake' AND subject_id=? ORDER BY evaluated_at DESC LIMIT 1").all(focus.subject_id);
      const claims = db.query("SELECT c.statement, c.claim_type, c.polarity, c.confidence FROM claims c JOIN evidence_links e ON e.claim_id=c.id WHERE e.subject_type='company' AND e.subject_id=?").all(focus.subject_id);
      focusBlock = `\n<focused_subject>\n${JSON.stringify({ type: 'company', company, people, opportunities, assessments, claims }, null, 2)}\n</focused_subject>`;
    }
  } else if (focus?.subject_type === 'industry' && focus.subject_id) {
    const industry = db.query('SELECT * FROM industries WHERE id=?').get(focus.subject_id);
    if (industry) {
      const valueChain = db.query('SELECT role_name, margin_profile, bottleneck_summary FROM value_chain_nodes WHERE industry_id=? ORDER BY position_order').all(focus.subject_id);
      const segments = db.query('SELECT name, procurement_friction, growth_stress_summary, recommended_initial_offer FROM buyer_segments WHERE industry_id=?').all(focus.subject_id);
      const claims = db.query("SELECT c.statement, c.claim_type, c.polarity, c.confidence FROM claims c JOIN evidence_links e ON e.claim_id=c.id WHERE e.subject_type='industry' AND e.subject_id=?").all(focus.subject_id);
      focusBlock = `\n<focused_subject>\n${JSON.stringify({ type: 'industry', industry, valueChain, segments, claims }, null, 2)}\n</focused_subject>`;
    }
  }

  const thesis = operator.operator_thesis_md;
  delete operator.operator_thesis_md;
  const useOperatorContext = options.includeThesis !== false;
  const thesisBlock = useOperatorContext && typeof thesis === 'string' && thesis.trim()
    ? `\n<operator_hypotheses>\n${JSON.stringify(thesis)}\n</operator_hypotheses>`
    : '';
  const operatorBlock = useOperatorContext
    ? `<operator_context>\n${JSON.stringify({ profile: operator, capabilities, offerings }, null, 2)}\n</operator_context>\n`
    : '';
  const adaptiveMemory = useOperatorContext ? `${buildAdaptiveMemoryPromptBlock(db)}\n` : '';
  const snapshot = useOperatorContext
    ? { seeded_industries: seededIndustries, ...priorities, active_pursuits: activePursuits, upcoming_events: upcomingEvents }
    : { seeded_industries: seededIndustries };
  return `<current_date>${new Date().toISOString().slice(0, 10)}</current_date>\n${operatorBlock}<geography_context>\n${JSON.stringify(geography, null, 2)}\n</geography_context>${thesisBlock}\n${adaptiveMemory}<workspace_snapshot>\n${JSON.stringify(snapshot, null, 2)}\n</workspace_snapshot>${focusBlock}`;
}
