import type { Database } from 'bun:sqlite';

export type Dimensions = Record<string, number | null | undefined>;
export type Weights = Record<string, number>;
export const defaultWeights = {
  industry_macro: { financial_health:.3, funded_demand_backlog:.25, value_chain_profit_pool:.2, realized_growth:.15, low_structural_risk:.1 },
  buyer_segment: { buyer_financial_health:.3, urgent_funded_problems:.25, decision_maker_access:.2, economic_growth:.15, operator_skill_advantage:.1 },
  company_handshake: { decision_maker_access:.3, local_geo_meeting_practicality:.2, relationship_or_event_path:.2, buyer_capacity_and_urgency:.2, operator_credibility_fit:.1 },
};
export const nonLocalHandshakeWeights: Weights = {
  decision_maker_access: 0.35,
  local_geo_meeting_practicality: 0.05,
  relationship_or_event_path: 0.15,
  buyer_capacity_and_urgency: 0.30,
  operator_credibility_fit: 0.15,
};
export function scoreDimensions(dimensions: Dimensions, weights: Weights) {
  const entries = Object.entries(weights); const total = entries.reduce((n,[,w])=>n+w,0);
  if (!entries.length || entries.some(([,w])=>!Number.isFinite(w) || w<=0) || Math.abs(total-1)>0.000001) throw new Error('Weights must be positive and sum to 1');
  let known=0, weighted=0; const missing_dimensions:string[]=[];
  for (const [key,w] of entries) { const v=dimensions[key]; if (v == null) { missing_dimensions.push(key); continue; } if (!Number.isInteger(v) || v<1 || v>5) throw new Error(`Invalid rating: ${key}`); known+=w; weighted+=w*v/5; }
  const coverage=Math.round(known*1e10)/1e10; const score=known ? Math.round(1000*weighted/known)/10 : null;
  return { score, coverage, missing_dimensions, effective_rank_score: score == null ? null : score*(.5+.5*coverage) };
}
export type AssessmentSubject = 'industry' | 'buyer_segment' | 'company_handshake';
export const assessmentDimensionNames = [...new Set(Object.values(defaultWeights).flatMap(Object.keys))] as [string, ...string[]];

type HandshakeContext = {
  facility_role?: string | null;
  procurement_friction?: string | null;
  outside_target_size?: boolean;
  owner_led_mismatch?: boolean;
  has_person?: boolean;
  has_relationship?: boolean;
  has_event_orbit?: boolean;
  has_met_person?: boolean;
  has_confirmed_pain?: boolean;
  has_approved_budget?: boolean;
};
export function scoreHandshake(dimensions: Dimensions, weights: Weights = defaultWeights.company_handshake, options: HandshakeContext = {}) {
  const d = { ...dimensions };
  if (options.has_met_person) d.relationship_or_event_path = Math.max(d.relationship_or_event_path ?? 0, 4);
  if (options.has_confirmed_pain) d.buyer_capacity_and_urgency = Math.max(d.buyer_capacity_and_urgency ?? 0, 3);
  if (options.has_approved_budget) {
    d.buyer_capacity_and_urgency = 5;
    d.decision_maker_access = Math.max(d.decision_maker_access ?? 0, 4);
  }
  if (d.decision_maker_access != null && (options.facility_role === 'branch_no_authority' ||
      (options.procurement_friction === 'high_enterprise_rfp' && !options.has_approved_budget))) {
    d.decision_maker_access = Math.min(2, d.decision_maker_access);
  }
  if (options.owner_led_mismatch && !options.has_approved_budget && d.decision_maker_access != null) {
    d.decision_maker_access = Math.min(3, d.decision_maker_access);
  }
  if (!options.has_person && !options.has_relationship && !options.has_event_orbit && !options.has_met_person && d.relationship_or_event_path != null) {
    d.relationship_or_event_path = Math.min(2, d.relationship_or_event_path);
  }
  if (options.outside_target_size && !options.has_approved_budget && d.buyer_capacity_and_urgency != null) {
    d.buyer_capacity_and_urgency = Math.min(2, d.buyer_capacity_and_urgency);
  }
  return { ...scoreDimensions(d, weights), dimensions: d };
}
export function cashLedger(events: {event_type:string,amount_usd:number}[], budget: number) {
  const sum=(type:string)=>events.filter(e=>e.event_type===type).reduce((n,e)=>n+e.amount_usd,0);
  return { cash_collected_usd:sum('cash_collected'), delivery_expense_usd:sum('delivery_expense'), bd_travel_expense_usd:sum('bd_travel_expense'), spendable_bd_budget_usd:budget, net_collected_contribution_usd:sum('cash_collected')-sum('delivery_expense')-sum('bd_travel_expense') };
}
export const netContributionIfPaid = (cash:number, delivery:number, travel:number):number => cash-delivery-travel;

const legacyMetricDimensions: Record<string, string> = {
  operating_margin_pct: 'financial_health',
  peer_operating_margin_pct: 'financial_health',
  return_on_assets_pct: 'financial_health',
  operating_cash_flow_usd: 'financial_health',
  backlog_months: 'funded_demand_backlog',
  funded_backlog_usd: 'funded_demand_backlog',
  revenue_growth_realized_pct: 'realized_growth',
  realized_output_growth_pct: 'realized_growth',
};

type ScoringProfile = {
  geography_mode: string | null;
  scoring_weights_json: string | null;
  target_buyer_revenue_min_usd: number | null;
  target_buyer_revenue_max_usd: number | null;
  target_buyer_employee_min: number | null;
  target_buyer_employee_max: number | null;
  prefer_owner_led_buyers: number | null;
};
type Evidence = { statement: string | null; assessment_dimensions_json: string | null; metric_name: string | null; metric_value: number | null; metric_unit: string | null };

const freshEvidence = (db: Database, type: AssessmentSubject, id: string, now: string) =>
  db.query(`
    SELECT c.statement, e.assessment_dimensions_json, c.metric_name, c.metric_value, c.metric_unit
    FROM evidence_links e JOIN claims c ON c.id=e.claim_id JOIN sources s ON s.id=c.source_id
    WHERE e.subject_type=? AND e.subject_id=? AND c.status='current' AND coalesce(c.confidence,'medium') != 'low'
      AND ((c.claim_type IN ('observed_fact','calculated','company_disclosure') AND s.url IS NOT NULL AND s.excerpt_path IS NOT NULL
          AND julianday(s.retrieved_at) + coalesce(s.freshness_days,90) >= julianday(?))
        OR (c.created_by='operator' AND c.claim_type IN ('customer_confirmed','commercial_outcome')
          AND s.source_category IN ('operator_note','operator_interview')))
    ORDER BY c.created_at DESC, c.id
  `).all(type === 'company_handshake' ? 'company' : type, id, now) as Evidence[];

function evidenceDimensions(type: AssessmentSubject, evidence: Evidence[]) {
  const supported = new Set<string>();
  for (const item of evidence) {
    let tags: unknown;
    try { tags = JSON.parse(item.assessment_dimensions_json ?? 'null'); } catch { /* ignore malformed historical data */ }
    const numericMetric = item.metric_name && Number.isFinite(item.metric_value) ? legacyMetricDimensions[item.metric_name] : null;
    if (type === 'industry' && numericMetric) supported.add(numericMetric);
    if (!Array.isArray(tags)) continue;
    for (const tag of tags) {
      if (typeof tag !== 'string') continue;
      if (type === 'industry' && ['financial_health', 'realized_growth'].includes(tag) && numericMetric !== tag) continue;
      supported.add(tag);
    }
  }
  return supported;
}

function handshakeContext(db: Database, id: string, evidence: Evidence[], profile: ScoringProfile | null, now: string): HandshakeContext {
  const company = db.query(`
    SELECT c.facility_role, c.ownership_type, c.local_purchasing_authority, c.employee_band, s.procurement_friction
    FROM companies c LEFT JOIN buyer_segments s ON s.id=c.buyer_segment_id WHERE c.id=?
  `).get(id) as {
    facility_role: string | null; ownership_type: string | null; local_purchasing_authority: string | null;
    employee_band: string | null; procurement_friction: string | null;
  } | null;
  // A named executive on a public page is not a route to them. Only the operator's own contact counts.
  const hasPerson = !!db.query('SELECT 1 FROM people WHERE company_id=? AND role_title IS NOT NULL AND is_private_contact=1 LIMIT 1').get(id);
  const hasRelationship = !!db.query(`
    SELECT 1 FROM relationships r JOIN people p ON p.id=r.to_person_id
    WHERE p.company_id=? AND r.path_status IN ('intro_planned','intro_requested','intro_made','met_directly') LIMIT 1
  `).get(id);
  const hasEvent = !!db.query(`
    SELECT 1 FROM events, json_each(CASE WHEN json_valid(related_company_ids_json) THEN related_company_ids_json ELSE '[]' END)
    WHERE json_each.value=? AND julianday(verified_at) + 90 >= julianday(?) AND start_at>=?
      AND coalesce(attendance_status,'suggested')!='skipped' LIMIT 1
  `).get(id, now, now);
  const meeting = db.query(`
    SELECT max(m.person_id IS NOT NULL) AS met_person,
      max(m.approved_budget_usd > 0 AND coalesce(o.stage,'target_identified') NOT IN ('paused','rejected','delivered')) AS approved_budget,
      max(CASE WHEN json_valid(m.confirmed_pains_json) AND coalesce(o.stage,'target_identified') NOT IN ('paused','rejected','delivered')
        THEN json_array_length(m.confirmed_pains_json) > 0 ELSE 0 END) AS confirmed_pain
    FROM meetings m LEFT JOIN opportunities o ON o.id=m.opportunity_id
    WHERE m.company_id=? AND m.created_by='operator' AND julianday(m.occurred_at)<=julianday(?)
  `).get(id, now) as { met_person: number | null; approved_budget: number | null; confirmed_pain: number | null };
  const revenue = evidence.find(item => item.metric_name === 'annual_revenue_usd' && item.metric_unit?.toUpperCase() === 'USD' && (item.metric_value ?? 0) > 0)?.metric_value;
  const cachedEmployeeFloor = Number(company?.employee_band?.match(/^\s*([\d,]+)/)?.[1]?.replaceAll(',', ''));
  const citedEmployeeCount = evidence.find(item => item.metric_name === 'employee_count' && (item.metric_value ?? 0) > 0)?.metric_value;
  // Historical records used free text. Only reuse a headcount if it matches a current company claim.
  const employeeCount = citedEmployeeCount ?? (Number.isFinite(cachedEmployeeFloor) && evidence.some(item =>
    [...(item.statement ?? '').matchAll(/\b([\d,]+)\+?\s+(?:employees|people|team members)\b/gi)]
      .some(match => Number(match[1]?.replaceAll(',', '')) === cachedEmployeeFloor)
  ) ? cachedEmployeeFloor : null);
  const min = profile?.target_buyer_revenue_min_usd ?? 0;
  const max = profile?.target_buyer_revenue_max_usd ?? Infinity;
  return {
    facility_role: company?.facility_role,
    procurement_friction: company?.procurement_friction,
    outside_target_size: revenue != null
      ? min <= max && (revenue < min || revenue > max)
      : employeeCount != null && (
          (profile?.target_buyer_employee_min != null && employeeCount < profile.target_buyer_employee_min) ||
          (profile?.target_buyer_employee_max != null && employeeCount > profile.target_buyer_employee_max)
        ),
    owner_led_mismatch: profile?.prefer_owner_led_buyers === 1 && evidence.length > 0 &&
      company?.local_purchasing_authority !== 'confirmed' &&
      ['pe_backed_platform','public','subsidiary','franchise'].includes(company?.ownership_type ?? ''),
    has_person: hasPerson,
    has_relationship: hasRelationship,
    has_event_orbit: hasEvent,
    has_met_person: !!meeting.met_person || !!db.query(`
      SELECT 1 FROM relationships r JOIN people p ON p.id=r.to_person_id
      WHERE p.company_id=? AND r.path_status='met_directly' AND r.created_by='operator' LIMIT 1
    `).get(id),
    has_confirmed_pain: !!meeting.confirmed_pain,
    has_approved_budget: !!meeting.approved_budget,
  };
}

/** Recalculate automatic assessments when evidence, meetings or weights change. */
export function recomputeAssessments(db: Database): boolean {
  const profile = db.query(`
    SELECT geography_mode, scoring_weights_json, target_buyer_revenue_min_usd, target_buyer_revenue_max_usd,
      target_buyer_employee_min, target_buyer_employee_max, prefer_owner_led_buyers FROM operator_profile WHERE id='default'
  `).get() as ScoringProfile | null;
  let configured: Record<string, Weights> = {};
  try { configured = JSON.parse(profile?.scoring_weights_json || '{}') ?? {}; } catch { /* use defaults */ }
  const now = new Date().toISOString();
  const seeded = db.query(`
    INSERT INTO assessments (id, subject_type, subject_id, assessment_kind, dimensions_json, evaluated_at, created_by, created_at)
    SELECT 'assessment-firsthand-' || c.id, 'company_handshake', c.id, 'company_handshake', '{}', ?, 'operator', ?
    FROM companies c
    WHERE EXISTS (SELECT 1 FROM meetings m WHERE m.company_id=c.id AND m.created_by='operator' AND julianday(m.occurred_at)<=julianday(?)
      AND (m.person_id IS NOT NULL OR m.approved_budget_usd > 0 OR
        CASE WHEN json_valid(m.confirmed_pains_json) THEN json_array_length(m.confirmed_pains_json) > 0 ELSE 0 END))
    AND NOT EXISTS (SELECT 1 FROM assessments a WHERE a.subject_type='company_handshake' AND a.subject_id=c.id)
  `).run(now, now, now).changes;
  const assessments = db.query(`
    SELECT id, subject_type, subject_id, dimensions_json, effective_dimensions_json, score_0_to_100, coverage_0_to_1, missing_dimensions_json
    FROM assessments WHERE coalesce(is_manual_override,0)=0 AND subject_type IN ('industry','buyer_segment','company_handshake')
  `).all() as {
    id: string; subject_type: AssessmentSubject; subject_id: string; dimensions_json: string | null;
    effective_dimensions_json: string | null; score_0_to_100: number | null; coverage_0_to_1: number | null; missing_dimensions_json: string | null;
  }[];
  const update = db.query('UPDATE assessments SET score_0_to_100=?, coverage_0_to_1=?, missing_dimensions_json=?, effective_dimensions_json=? WHERE id=?');
  let changed = seeded > 0;
  for (const assessment of assessments) {
    const type = assessment.subject_type;
    const kind = type === 'industry' ? 'industry_macro' : type;
    let ratings: Dimensions;
    try { ratings = JSON.parse(assessment.dimensions_json ?? '{}') as Dimensions; } catch { continue; }
    if (!ratings || Array.isArray(ratings) || typeof ratings !== 'object') continue;
    const weights = configured[kind] ?? (
      type === 'company_handshake' && profile?.geography_mode && profile.geography_mode !== 'local_tiers'
        ? nonLocalHandshakeWeights
        : defaultWeights[kind]
    );
    const evidence = freshEvidence(db, type, assessment.subject_id, now);
    const supported = evidenceDimensions(type, evidence);
    const dimensions = Object.fromEntries(Object.keys(weights).map(key => [key, supported.has(key) ? ratings[key] ?? null : null]));
    try {
      const result = type === 'company_handshake'
        ? scoreHandshake(dimensions, weights, handshakeContext(db, assessment.subject_id, evidence, profile, now))
        : { ...scoreDimensions(dimensions, weights), dimensions };
      const missing = JSON.stringify(result.missing_dimensions);
      const effective = JSON.stringify(result.dimensions);
      if (result.score === assessment.score_0_to_100 && result.coverage === assessment.coverage_0_to_1 &&
          missing === assessment.missing_dimensions_json && effective === assessment.effective_dimensions_json) continue;
      update.run(result.score, result.coverage, missing, effective, assessment.id);
      changed = true;
    } catch (error) {
      if (!(error instanceof Error) || !/^(Weights must|Invalid rating:)/.test(error.message)) throw error;
    }
  }
  return changed;
}

// The market signal moves priority within a list without changing the company's score or coverage.
// Local buyer-segment evidence carries more weight than a broad industry average.
export const companyMarketAssessmentsSql = `
  LEFT JOIN assessments market ON market.id=(
    SELECT id FROM assessments WHERE subject_type='industry' AND subject_id=c.industry_id
    ORDER BY is_manual_override DESC, evaluated_at DESC, id DESC LIMIT 1
  )
  LEFT JOIN assessments segment ON segment.id=(
    SELECT id FROM assessments WHERE subject_type='buyer_segment' AND subject_id=c.buyer_segment_id
    ORDER BY is_manual_override DESC, evaluated_at DESC, id DESC LIMIT 1
  )`;
export const companyRankSql = `a.score_0_to_100 * (0.5 + 0.5 * COALESCE(a.coverage_0_to_1,0)) *
  CASE WHEN a.is_manual_override=1 THEN 1 ELSE 1
    + COALESCE(0.30 * market.coverage_0_to_1 * (market.score_0_to_100 / 100.0 - 0.6),0)
    + COALESCE(0.50 * segment.coverage_0_to_1 * (segment.score_0_to_100 / 100.0 - 0.6),0) END`;
