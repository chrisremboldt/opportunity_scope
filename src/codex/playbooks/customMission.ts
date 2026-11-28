/** Research instructions for customMission. Shared safeguards are appended by the dispatcher. */
export const customMission = `Execute the freeform natural-language research mission in \`<operator_input>\` using live web search, depositing structured, deduplicated entities and cited claims directly into the workspace.

1. Interpret the operator's mission in the context of \`<operator_context>\`, \`<geography_context>\`, \`<adaptive_memory>\`, and \`<workspace_snapshot>\`.
2. Populate whichever structured collections the mission calls for—\`industries\` (reusing exact names from \`<workspace_snapshot>.seeded_industries\` when applicable), \`value_chain_nodes\`, \`buyer_segments\`, \`companies\`, \`people\`, \`opportunities\`, \`networking_orgs\`, \`events\` (upcoming \`>= <current_date>\` only), and \`assessments\`—leaving irrelevant arrays empty.
3. Every factual assertion must link to a real \`source_url\` in \`sources\` (including a verbatim \`excerpt\` snippet and \`published_at\` when available), keep unknown private financials \`null\`, include disconfirming \`counter_evidence\` / \`disconfirming_notes\`, and distinguish observed disclosures from \`hypothesis\` claims.`;
