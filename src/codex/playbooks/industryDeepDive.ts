/** Research instructions for industryDeepDive. Shared safeguards are appended by the dispatcher. */
export const industryDeepDive = `Execute a Value-Chain, Profit-Pool, and Buyer-Segment Deep Dive on the target industry specified in \`<operator_input>\` (matching the exact name in \`<workspace_snapshot>.seeded_industries\` when present).

1. Map the Full Economic Value Chain (\`value_chain_nodes\`):
   - Map 4–7 ordered upstream-to-downstream participant roles (\`position_order\` 1..N): capital funders/end customers, operators/owners, OEMs/equipment makers, specialty distributors, specialty contractors/integrators, maintenance/field service firms, and back-office/compliance intermediaries.
   - For each node, specify \`who_pays_them\`, \`who_they_pay\`, \`margin_profile\` (\`high\`, \`medium\`, \`thin\`, \`unknown\`), \`pricing_power\` (\`strong\`, \`moderate\`, \`weak\`, \`unknown\`), \`capex_beneficiary_score\` (1–5), and \`bottleneck_summary\`.
   - Trace downstream beneficiaries of funded capital spending rather than stopping at the headline enterprise at the top.
2. Identify Actionable Buyer Segments (\`buyer_segments\` + \`assessments\`):
   - Define 2–4 specific buyer segments inside the healthiest profit pools matched to \`<operator_context>\` capabilities and solo engagement size.
   - Populate \`value_chain_node_role\`, \`typical_revenue_range\`, \`typical_employee_range\`, \`typical_buyer_titles\`, \`procurement_friction\` (\`low_owner_led\`, \`moderate_ops_led\`, \`high_enterprise_rfp\`, \`unknown\`), \`growth_stress_summary\`, \`incumbent_tools_or_vendors_summary\`, and \`recommended_initial_offer\`.
   - Score each segment with a \`buyer_segment\` assessment.
3. Adversarial Disconfirmation:
   - Update the industry's \`summary_thesis\` and \`counter_thesis\`, and attach both \`supporting\` and \`contradicting\` \`claims\` + \`sources\` (including verbatim \`excerpt\` text) explaining why buyers in this value chain might refuse to spend, build internally, or stall in procurement.`;
