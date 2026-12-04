import { isTimeZone } from './dates';
import { z } from 'zod';
import { defaultWeights } from './scoring';

const text = z.string().trim().max(20000);
const requiredText = text.min(1);
const optionalText = text.nullable().optional();
const number = z.number().finite();
const amount = number.nonnegative();
const optionalAmount = amount.nullable().optional();
const integer = z.number().int().nonnegative();
const flag = z.union([z.boolean(), z.literal(0), z.literal(1)]);
const tier = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);
const date = z.iso.datetime({ offset: true }).transform(v => new Date(v).toISOString());
const optionalDate = date.nullable().optional();
const url = z
  .string()
  .url()
  .refine(v => {
    try {
      return ['http:', 'https:'].includes(new URL(v).protocol);
    } catch {
      return false;
    }
  }, 'Use an HTTP or HTTPS URL');
const optionalUrl = url.nullable().optional();
const identifier = z.string().trim().min(1).max(200);
const optionalId = identifier.nullable().optional();
const stringArray = z.array(z.string().max(2000)).max(1000);
const jsonArray = z.union([
  stringArray,
  z.string().refine(v => {
    try {
      return stringArray.safeParse(JSON.parse(v)).success;
    } catch {
      return false;
    }
  }, 'Expected a JSON string array'),
]);
const rating = z.number().int().min(1).max(5).nullable();

const scoreWeights = z.record(z.string(), z.unknown()).superRefine((data, ctx) => {
  if (data.min_coverage_threshold !== undefined && !z.number().min(0).max(1).safeParse(data.min_coverage_threshold).success) {
    ctx.addIssue({ code: 'custom', message: 'Coverage threshold must be between 0 and 1' });
  }
  for (const model of Object.keys(defaultWeights) as (keyof typeof defaultWeights)[]) {
    if (data[model] === undefined) continue;
    const value = data[model];
    const expected = Object.keys(defaultWeights[model]);
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== [...expected].sort().join(',')) {
      ctx.addIssue({ code: 'custom', message: `${model} must contain exactly the configured dimensions` });
      continue;
    }
    const weights = Object.values(value as Record<string, unknown>);
    if (!weights.every(w => typeof w === 'number' && Number.isFinite(w) && w > 0) || Math.abs((weights as number[]).reduce((a, b) => a + b, 0) - 1) > 1e-6) {
      ctx.addIssue({ code: 'custom', message: `${model} weights must be positive and sum to 1` });
    }
  }
  if (Object.keys(data).some(k => !['min_coverage_threshold', ...Object.keys(defaultWeights)].includes(k))) {
    ctx.addIssue({ code: 'custom', message: 'Unrecognized scoring weight model' });
  }
});

const weightInput = z.union([
  scoreWeights,
  z.string().refine(v => {
    try {
      return scoreWeights.safeParse(JSON.parse(v)).success;
    } catch {
      return false;
    }
  }, 'Invalid scoring weights'),
]);

const geographyMode = z.enum(['local_tiers', 'cities', 'states', 'us_national']);
const stateCode = z
  .string()
  .trim()
  .regex(/^[a-z]{2}$/i, 'Use a two-letter US state code (e.g. NC)')
  .transform(v => v.toUpperCase());
const stateArray = z.array(stateCode).max(60);
const stateJsonArray = z.union([
  stateArray,
  z.string().refine(v => {
    try {
      return stateArray.safeParse(JSON.parse(v)).success;
    } catch {
      return false;
    }
  }, 'Expected a JSON array of two-letter US state codes'),
]);

const profile = z
  .object({
    name: requiredText.optional(),
    headline: optionalText,
    bio_summary: optionalText,
    sales_background: optionalText,
    domain_and_delivery_background: optionalText,
    operator_thesis_md: optionalText,
    geography_mode: geographyMode.optional(),
    target_states: stateJsonArray.optional(),
    target_states_json: stateJsonArray.optional(),
    target_cities: jsonArray.optional(),
    target_cities_json: jsonArray.optional(),
    home_city: optionalText,
    home_state: optionalText,
    home_country: optionalText,
    origin_zip: optionalText,
    home_region_label: optionalText,
    home_time_zone: z.string().refine(isTimeZone, 'Use a valid IANA time zone').nullable().optional(),
    cbsa_code: z.string().regex(/^\d{5}$/).nullable().optional(),
    tier1_label: optionalText,
    tier1_radius_minutes: integer.optional(),
    tier1_cities: jsonArray.optional(),
    tier1_cities_json: jsonArray.optional(),
    tier2_label: optionalText,
    tier2_radius_minutes: integer.optional(),
    tier2_cities: jsonArray.optional(),
    tier2_cities_json: jsonArray.optional(),
    tier3_label: optionalText,
    tier3_radius_minutes: integer.optional(),
    tier3_cities: jsonArray.optional(),
    tier3_cities_json: jsonArray.optional(),
    weekly_hours_available: optionalAmount,
    max_concurrent_projects: integer.optional(),
    target_first_revenue_days: integer.optional(),
    min_engagement_usd: optionalAmount,
    target_engagement_usd: optionalAmount,
    target_buyer_revenue_min_usd: optionalAmount,
    target_buyer_revenue_max_usd: optionalAmount,
    target_buyer_employee_min: integer.nullable().optional(),
    target_buyer_employee_max: integer.nullable().optional(),
    prefer_owner_led_buyers: flag.optional(),
    allow_cold_outreach: flag.optional(),
    spendable_bd_budget_usd: amount.optional(),
    auto_git_sync: flag.optional(),
    scoring_weights: weightInput.optional(),
    scoring_weights_json: weightInput.optional(),
  })
  .strict();

const capabilityMutation = z
  .object({
    name: requiredText,
    category: requiredText,
    kind: z.enum(['delivery', 'commercial_relationship', 'domain']),
    proficiency: z.number().int().min(1).max(5),
    evidence_summary: optionalText,
    transferable_to: optionalText,
  })
  .strict();

const offeringMutation = z
  .object({
    name: requiredText,
    offering_type: z.enum([
      'diagnostic_advisory',
      'project_service',
      'custom_implementation',
      'retainer_managed',
      'training_workshop',
      'product_licensing',
      'fractional_or_employment',
      'partnership',
    ]),
    typical_price_min_usd: optionalAmount,
    typical_price_max_usd: optionalAmount,
    typical_duration_weeks: optionalAmount,
    solo_deliverable: flag.optional(),
    description: optionalText,
  })
  .strict();

const industry = z
  .object({
    name: requiredText.optional(),
    slug: requiredText.optional(),
    description: optionalText,
    naics_codes: jsonArray.optional(),
    naics_codes_json: jsonArray.optional(),
    category_type: z.enum(['naics_sector', 'custom_cross_naics']).optional(),
    us_establishments: optionalAmount,
    local_establishments: optionalAmount,
    local_location_quotient: optionalAmount,
    revenue_growth_realized_pct: number.nullable().optional(),
    employment_growth_forecast_pct: number.nullable().optional(),
    operating_margin_pct: number.nullable().optional(),
    cash_conversion_signal: z.enum(['strong', 'mixed', 'weak', 'unknown']).nullable().optional(),
    backlog_months: optionalAmount,
    demand_durability: z.enum(['structural', 'contract_backed', 'cyclical', 'subsidy_dependent', 'speculative', 'unknown']).nullable().optional(),
    summary_thesis: optionalText,
    counter_thesis: optionalText,
    research_depth: z.enum(['seeded', 'scanned', 'deep_dived']).optional(),
    operator_status: z.enum(['active', 'watch', 'dismissed']).optional(),
    dismissal_reason: optionalText,
  })
  .strict();

const company = z
  .object({
    name: requiredText,
    website: optionalUrl,
    city: optionalText,
    state: optionalText,
    address_precision: z.enum(['exact', 'city', 'metro', 'national']).optional(),
    geographic_tier: tier.optional(),
    estimated_drive_minutes: integer.nullable().optional(),
    industry_id: optionalId,
    buyer_segment_id: optionalId,
    ownership_type: z.enum(['owner_operated', 'private_independent', 'pe_backed_platform', 'public', 'subsidiary', 'franchise', 'unknown']).optional(),
    facility_role: z.enum(['hq', 'regional_office_with_authority', 'branch_no_authority', 'operating_site_unknown_authority']).optional(),
    local_purchasing_authority: z.enum(['confirmed', 'likely', 'unlikely', 'unknown']).optional(),
    employee_band: optionalText,
    revenue_band: optionalText,
    financial_health_signal: z.enum(['strong', 'stable', 'strained', 'unknown']).optional(),
    growth_signals: jsonArray.optional(),
    growth_signals_json: jsonArray.optional(),
    systems_or_ops_notes: optionalText,
    why_now_summary: optionalText,
    disconfirming_notes: optionalText,
    operator_notes: optionalText,
    operator_status: z.enum(['target', 'pinned', 'active_pursuit', 'dismissed']).optional(),
    dismissal_reason: optionalText,
  })
  .strict();

const person = z
  .object({
    full_name: requiredText,
    company_id: optionalId,
    role_title: optionalText,
    role_category: z.enum(['owner_founder', 'exec_ops', 'exec_finance', 'exec_tech', 'exec_commercial', 'department_lead', 'connector_peer', 'other']).optional(),
    is_local_market: flag.nullable().optional(),
    purchasing_authority: z.enum(['confirmed', 'likely', 'influencer_only', 'unknown']).optional(),
    public_profile_url: optionalUrl,
    verified_at: optionalDate,
    is_private_contact: flag.optional(),
    private_notes: optionalText,
  })
  .strict();

const relationship = z
  .object({
    from_person_id: identifier,
    to_person_id: identifier,
    org_id: optionalId,
    relationship_strength: z.enum(['direct_warm', 'acquaintance', 'shared_group', 'second_degree']).optional(),
    path_status: z.enum(['possible', 'intro_planned', 'intro_requested', 'intro_made', 'met_directly']).optional(),
    context_notes: optionalText,
    is_private: flag.optional(),
  })
  .strict();

const event = z
  .object({
    title: requiredText,
    start_at: date,
    org_id: optionalId,
    industry_id: optionalId,
    end_at: optionalDate,
    venue_name: optionalText,
    city: optionalText,
    state: optionalText,
    is_virtual: flag.optional(),
    cost_usd: optionalAmount,
    source_url: optionalUrl,
    verified_at: optionalDate,
    geographic_tier: tier.optional(),
    expected_buyer_roles: optionalText,
    confirmed_speakers_sponsors: jsonArray.optional(),
    confirmed_speakers_sponsors_json: jsonArray.optional(),
    related_company_ids: jsonArray.optional(),
    related_company_ids_json: jsonArray.optional(),
    handshake_potential_score: rating.optional(),
    prep_brief_md: optionalText,
    attendance_status: z.enum(['suggested', 'planned', 'attended', 'skipped']).optional(),
    debrief_notes: optionalText,
  })
  .strict();

const opportunity = z
  .object({
    title: requiredText,
    company_id: optionalId,
    buyer_segment_id: optionalId,
    primary_person_id: optionalId,
    offering_id: optionalId,
    problem_statement: optionalText,
    workflow_affected: optionalText,
    validation_level: z.enum(['hypothesis', 'pattern_observed', 'customer_confirmed', 'budget_confirmed', 'paid_contract']).optional(),
    estimated_annual_cost_of_pain_usd: optionalAmount,
    cost_assumptions_text: optionalText,
    proposed_solution_summary: optionalText,
    credible_angle_for_operator: optionalText,
    best_access_route: optionalText,
    next_action: optionalText,
    next_action_due_at: optionalDate,
    stage: z
      .enum([
        'target_identified',
        'access_path_selected',
        'conversation_held',
        'discovery_qualified',
        'proposal_sent',
        'signed',
        'delivered',
        'paused',
        'rejected',
      ])
      .optional(),
    rejection_reason: optionalText,
    expected_deal_usd: optionalAmount,
    expected_delivery_cost_usd: optionalAmount,
    expected_travel_bd_cost_usd: optionalAmount,
  })
  .strict();

const meeting = z
  .object({
    company_id: optionalId,
    person_id: optionalId,
    opportunity_id: optionalId,
    event_id: optionalId,
    occurred_at: optionalDate,
    meeting_type: z.enum(['coffee_in_person', 'event_chat', 'office_visit', 'phone_video']).optional(),
    raw_notes: requiredText,
    confirmed_pains: jsonArray.optional(),
    confirmed_pains_json: jsonArray.optional(),
    budget_authority_learned: optionalText,
    approved_budget_usd: optionalAmount,
    follow_up_action: optionalText,
    follow_up_due_at: optionalDate,
  })
  .strict();

const financialEvent = z
  .object({
    opportunity_id: optionalId,
    company_id: optionalId,
    event_type: z.enum(['proposal_sent', 'contract_signed', 'invoice_sent', 'cash_collected', 'delivery_expense', 'bd_travel_expense']),
    amount_usd: amount,
    occurred_at: optionalDate,
    notes: optionalText,
  })
  .strict();

const mutationSchemas = {
  operator_profile: profile,
  operator_capabilities: capabilityMutation,
  commercial_offerings: offeringMutation,
  industries: industry,
  companies: company,
  people: person,
  relationships: relationship,
  events: event,
  opportunities: opportunity,
  meetings: meeting,
  financial_events: financialEvent,
} as const;

export type OperatorMutationTable = keyof typeof mutationSchemas;

/** Reject unknown fields, including IDs, provenance, locks and internal timestamps. */
export function parseOperatorMutation(table: OperatorMutationTable, input: unknown, options: { partial?: boolean } = {}): Record<string, unknown> {
  const schema = mutationSchemas[table];
  return (options.partial ? schema.partial() : schema).parse(input) as Record<string, unknown>;
}

export const profileSchema = profile;
export const capabilitySchema = z
  .object({
    name: requiredText,
    category: requiredText,
    kind: z.enum(['delivery', 'commercial_relationship', 'domain']),
    proficiency: z.number().int().min(1).max(5),
  })
  .passthrough();
export const offeringSchema = z.object({ name: requiredText, offering_type: requiredText }).passthrough();
export const dispatchSchema = z.object({ text: requiredText, mode: z.enum(['auto', 'mission', 'note']).optional() }).strict();

export const onboardingInputSchema = z
  .object({
    name: requiredText,
    geography_mode: geographyMode.optional(),
    target_states: stateArray.optional(),
    target_cities: stringArray.optional(),
    home_city: optionalText,
    home_state: z
      .union([stateCode, z.literal('')])
      .nullable()
      .optional()
      .transform(v => (v ? v : null)),
    origin_zip: z
      .union([z.string().regex(/^\d{5}(?:-\d{4})?$/, 'Use a 5-digit US ZIP code'), z.literal('')])
      .nullable()
      .optional()
      .transform(v => (v ? v : null)),
    raw_background_and_goals: requiredText,
    min_engagement_usd: optionalAmount,
    target_engagement_usd: optionalAmount,
    target_buyer_employee_min: integer.nullable().optional(),
    target_buyer_employee_max: integer.nullable().optional(),
    allow_cold_outreach: flag.optional(),
    spendable_bd_budget_usd: amount,
  })
  .strict()
  .superRefine((data, ctx) => {
    const mode = data.geography_mode ?? 'local_tiers';
    if (mode === 'local_tiers') {
      if (!data.home_city?.trim()) ctx.addIssue({ code: 'custom', path: ['home_city'], message: 'Home city is required for local tier mode' });
      if (!data.home_state) ctx.addIssue({ code: 'custom', path: ['home_state'], message: 'Two-letter state code is required for local tier mode' });
      if (!data.origin_zip) ctx.addIssue({ code: 'custom', path: ['origin_zip'], message: 'ZIP code is required for local tier mode' });
    } else if (mode === 'states' && (!data.target_states || data.target_states.length === 0)) {
      ctx.addIssue({ code: 'custom', path: ['target_states'], message: 'Select at least one two-letter state code' });
    } else if (mode === 'cities' && (!data.target_cities || data.target_cities.filter(c => c.trim()).length === 0)) {
      ctx.addIssue({ code: 'custom', path: ['target_cities'], message: 'Enter at least one target city' });
    }
  });

export const gitSyncInputSchema = z
  .object({
    summary: z
      .string()
      .trim()
      .min(1)
      .max(150)
      .regex(/^[^\r\n]+$/)
      .optional(),
    push: z.boolean().optional(),
  })
  .strict();

export const censusInputSchema = z.object({
  naics: z.string().regex(/^\d{2,6}$/),
  industry_id: identifier.optional(),
  cbsa: z.string().regex(/^\d{5}$/).optional(),
  states: stateArray.optional(),
  scope: geographyMode.optional(),
}).strict();

export const runInputSchema = z
  .object({
    playbook: z.enum(['onboardingBootstrap', 'macroScan', 'industryDeepDive', 'localMarketHunt', 'eventScout', 'customMission', 'noteCaptureEnrich', 'copilot']),
    input: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export const copilotInputSchema = z
  .object({
    text: requiredText,
    thread_key: identifier.optional(),
    subject_type: z.enum(['company', 'industry']).optional(),
    subject_id: identifier.optional(),
  })
  .strict();

export const backupRestoreInputSchema = z.object({ name: z.string().regex(/^backup-\d+\.sqlite$/) }).strict();

export const assessmentOverrideSchema = z
  .object({
    subject_type: z.enum(['industry', 'buyer_segment', 'company_handshake']),
    subject_id: identifier,
    score_0_to_100: z.number().min(0).max(100),
    override_reason: requiredText,
  })
  .strict();

export const eventDebriefSchema = z
  .object({
    debrief_notes: requiredText,
    attendance_status: z.enum(['attended', 'skipped']).optional(),
    people_met: z
      .array(
        z
          .object({
            full_name: requiredText,
            role_title: optionalText,
            company_name: optionalText,
            confirmed_pain: optionalText,
          })
          .strict(),
      )
      .max(50)
      .optional(),
  })
  .strict();
