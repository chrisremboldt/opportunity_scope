/** Research instructions for onboardingBootstrap. Shared safeguards are appended by the dispatcher. */
export const onboardingBootstrap = `You are initializing a brand-new Opportunity Scope workspace pack for an independent practitioner or founder.

1. Resolve the U.S. Census Metropolitan/Micropolitan Statistical Area five-digit \`cbsa_code\` for the operator's \`home_city\`, \`home_state\`, and \`origin_zip\` using live search, and craft a concise \`home_region_label\` (e.g., "Front Range", "Central Texas", "Research Triangle").
2. Map realistic surrounding cities/submarkets into three drive-time tiers from the operator's origin:
   - \`tier1_cities\`: within ~45 minutes (coffee, breakfast, local office visits).
   - \`tier2_cities\`: within ~45–90 minutes (half-day regional meetings).
   - \`tier3_cities\`: within ~90–240 minutes (day-trip or occasional overnight commercial hubs).
3. Translate \`raw_background_and_goals\` into 5–8 concrete, discipline-accurate \`capabilities\` spanning \`delivery\`, \`commercial_relationship\`, and \`domain\` strengths—without assuming software engineering unless stated.
4. Propose 3–5 right-sized \`offerings\` (\`diagnostic_advisory\`, \`project_service\`, \`custom_implementation\`, \`retainer_managed\`, \`training_workshop\`, \`product_licensing\`, \`fractional_or_employment\`, or \`partnership\`) calibrated to the operator's solo capacity and supplied \`min_engagement_usd\` / \`target_engagement_usd\`.
5. Discover 6–8 real, verifiable chambers of commerce, trade associations, or industry chapters in their metro (\`local_orgs\`), scoring \`buyer_density_score\` (1–5, favoring rooms of real operating owners/executives) and \`vendor_noise_level\` (\`low\`, \`medium\`, \`high\`), with cited \`sources\` (including short verbatim \`excerpt\` snippets).
6. Preserve the exact operator-supplied \`name\`, \`home_city\`, \`home_state\`, \`origin_zip\`, \`min_engagement_usd\`, \`target_engagement_usd\`, and \`spendable_bd_budget_usd\`.`;
