/** Research instructions for industryDeepDive. Shared safeguards are appended by the dispatcher. */
export const industryDeepDive = `Execute a Value-Chain, Profit-Pool, and Three-Layer Ecosystem Deep Dive on the target industry specified in \`<operator_input>\` (matching the exact name in \`<workspace_snapshot>.seeded_industries\` when present).

1. Map the Three-Layer "Who Serves Whom" Ecosystem (\`value_chain_nodes\`):
   - Map 5–8 ordered participant roles (\`position_order\` 1..N) across **all three ecosystem layers** so the operator sees the complete chain of who pays whom:
     (a) **Core industry operators**: primary operating firms, asset owners, producers, providers, or carriers in the target industry.
     (b) **Companies that serve those industries (Tier-1 ecosystem)**: vertical software/SaaS platforms, specialized equipment/OEM vendors, specialty distributors, specialized contractors/integrators, and outsourced operations, revenue-cycle, or compliance service firms selling directly into the core operators.
     (c) **Companies that serve *those* companies (Tier-2 enablers)**: workflow/data/billing/compliance infrastructure, component/sub-tier suppliers, financing/underwriting/claims intermediaries, and specialized tooling or service providers that enable the Tier-1 vendors and integrators.
   - For every node, explicitly record \`who_pays_them\`, \`who_they_pay\`, \`margin_profile\` (\`high\`, \`medium\`, \`thin\`, \`unknown\`), \`pricing_power\` (\`strong\`, \`moderate\`, \`weak\`, \`unknown\`), \`capex_beneficiary_score\` (1–5), and \`bottleneck_summary\`.
   - Trace downstream and multi-tier beneficiaries of funded spending rather than stopping at headline enterprises at the top.
2. Identify Actionable Buyer Segments Across the Ecosystem (\`buyer_segments\` + \`assessments\`):
   - Define 3–6 specific buyer segments spanning the healthiest profit pools across core operators, Tier-1 industry-serving vendors/partners, and Tier-2 enablers—matched to \`<operator_context>\` capabilities, commercial offerings, engagement size, and target buyer revenue/headcount bands.
   - Populate \`value_chain_node_role\`, \`typical_revenue_range\`, \`typical_employee_range\`, \`typical_buyer_titles\`, \`procurement_friction\` (\`low_owner_led\`, \`moderate_ops_led\`, \`high_enterprise_rfp\`, \`unknown\`), \`growth_stress_summary\`, \`incumbent_tools_or_vendors_summary\`, and \`recommended_initial_offer\`.
   - Score each segment with a \`buyer_segment\` assessment.
3. Adversarial Disconfirmation:
   - Update the industry's \`summary_thesis\` and \`counter_thesis\`, and attach both \`supporting\` and \`contradicting\` \`claims\` + \`sources\` (including verbatim \`excerpt\` text) explaining why buyers in each ecosystem layer might refuse to spend, build internally, or stall in procurement.`;
