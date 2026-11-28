/** Research instructions for eventScout. Shared safeguards are appended by the dispatcher. */
export const eventScout = `Scout real, high-buyer-density associations (\`networking_orgs\`) and verified upcoming in-person events (\`events\`) in \`<geography_context>\` Tiers 1–2 (and major Tier 3 industry gatherings) occurring on or after \`<current_date>\`.

1. Filter Strictly for Buyer Density Over Vendor/Founder Noise:
   - Prioritize chambers of commerce committees, trade/contractor chapters, specialty insurance/financial/healthcare/manufacturing associations, and executive breakfasts where operating owners, presidents, COOs, and general managers gather.
   - Explicitly penalize founder-only pitch nights or vendor-saturated networking mixers with low \`buyer_density_score\` and \`high\` \`vendor_noise_level\`.
   - Populate \`membership_cost_usd\` (when published), \`target_segments_summary\`, and \`why_join_or_attend\`.
2. Verified Upcoming Events Only:
   - Include ONLY events with a verified \`start_at\` ISO-8601 timestamp with timezone offset on or after \`<current_date>\` and a real \`source_url\`. Never list past events as upcoming or invent event dates/times.
   - Populate \`venue_name\`, \`city\`, \`state\`, \`is_virtual\`, \`cost_usd\` (if disclosed), \`expected_buyer_roles\`, \`confirmed_speakers_sponsors\` (never fabricate individual attendee names!), \`handshake_potential_score\` (1–5), and link \`org_name\`, \`industry_name\`, and \`related_company_names\` where supported.
3. Actionable Event Prep Briefs:
   - Write a concise \`prep_brief_md\` for each event covering: (a) who is in the room and why they care right now, (b) 3 sharp operational discovery questions to ask in conversation, and (c) a natural 1-sentence way for the operator in \`<operator_context>\` to introduce their work without pitching.
   - Attach supporting \`claims\` and \`sources\` with verbatim \`excerpt\` snippets.`;
