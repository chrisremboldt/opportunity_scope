/** Research instructions for eventScout. Shared safeguards are appended by the dispatcher. */
export const eventScout = `Scout real, high-buyer-density associations (\`networking_orgs\`) and verified upcoming events (\`events\`) matched to \`<geography_context>\` and \`<operator_context>\`, occurring on or after \`<current_date>\`.

Geography Scope (\`<geography_context>.geography_mode\`):
- \`local_tiers\` (default): Prioritize Tiers 1–2 submarkets (plus major Tier 3 regional industry gatherings).
- \`cities\`: Scout chapters, executive forums, and industry events in the configured \`target_cities_json\` metros (assigning \`geographic_tier\` 1–3 when within drive range of a home origin, or \`4\` otherwise).
- \`states\`: Scout statewide conferences, regional chapters, and executive councils across \`target_states_json\` (\`geographic_tier: 4\` when outside local drive range).
- \`us_national\`: Scout major national industry conferences, vertical user conferences, trade shows, and executive summits across the United States (\`geographic_tier: 4\` when outside local drive range).

1. Filter Strictly for Buyer Density Matched to \`<operator_context>\`:
   - Match the rooms to who actually buys the operator's offerings: vertical B2B/SaaS/tech and engineering/ops summits, finance/CFO and revenue/CRO forums, healthcare/life-sciences/compliance councils, manufacturing/supply-chain/industrial trade associations, or regional chambers and specialty chapters where founders, CTOs, VPs, COOs, CFOs, presidents, and operating owners gather.
   - Explicitly penalize generic pitch nights or vendor-saturated networking mixers with low \`buyer_density_score\` and \`high\` \`vendor_noise_level\`.
   - Populate \`membership_cost_usd\` (when published), \`target_segments_summary\`, and \`why_join_or_attend\`.
2. Verified Upcoming Events Only:
   - Include ONLY events with a verified \`start_at\` ISO-8601 timestamp with timezone offset on or after \`<current_date>\` and a real \`source_url\`. Never list past events as upcoming or invent event dates/times.
   - Populate \`venue_name\`, \`city\`, \`state\`, \`is_virtual\`, \`cost_usd\` (if disclosed), \`expected_buyer_roles\`, \`confirmed_speakers_sponsors\` (never fabricate individual attendee names!), \`handshake_potential_score\` (1–5), and link \`org_name\`, \`industry_name\`, and \`related_company_names\` where supported.
3. Actionable Event Prep Briefs:
   - Write a concise \`prep_brief_md\` for each event covering: (a) who is in the room and why they care right now, (b) 3 sharp operational or commercial discovery questions to ask in conversation, and (c) a natural 1-sentence way for the operator in \`<operator_context>\` to introduce their work without pitching.
   - Attach supporting \`claims\` and \`sources\` with verbatim \`excerpt\` snippets.`;
