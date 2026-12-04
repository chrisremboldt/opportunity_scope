# CLAUDE.md — Instructions for Opportunity Scope

## 1. Operator Setup, Onboarding Interview & Lead-Gen Operations (READ FIRST)

When a user asks to **set up, install, configure, onboard, or run Opportunity Scope** for their startup or business—or asks you to help research industries, value chains, or B2B leads:

1. **Read and follow [`docs/AGENT_SETUP.md`](./docs/AGENT_SETUP.md) immediately.**
2. **Conduct the Operator Discovery Interview first:** Never silently invent the user's offerings, deal sizes, ideal buyer headcount/revenue, target verticals, or geography. Ask the 2-part interview in `docs/AGENT_SETUP.md` (business/offerings/buyer profile + starting industries, `geography_mode` [`states`, `cities`, `us_national`, or `local_tiers`], and `allow_cold_outreach`), then apply their answers via `bun run scope apply-pack` (or the `scope_configure_pack` MCP tool).
3. **Launch locally & wire tools:** Ensure `.env` is configured (`SCOPE_AGENT_PROVIDER`, optional `SCOPE_WORKSPACE_DIR`, and free `CENSUS_API_KEY` from `https://api.census.gov/data/key_signup.html`), start Opportunity Scope locally (`bun dev` or `bun run build && bun start`), verify `http://127.0.0.1:4310/api/runs/health`, and confirm `.mcp.json` + `.claude/skills/opportunity-scope/SKILL.md` + `bun run scope` CLI are ready.
4. **Operate the 3-Step Lead-Generation Funnel in order:**
   - **Step 1 (`macroScan` / `bun run scope scan`):** Discover thriving industry segments using US Census County Business Patterns density + realized growth, operating margins, and funded customer backlogs.
   - **Step 2 (`industryDeepDive` / `bun run scope deep-dive <industry>`):** Map the value-chain ecosystem—companies serving thriving industries, and companies serving *those* companies—to isolate urgent, funded profit pools.
   - **Step 3 (`localMarketHunt` / `bun run scope hunt [industry]`):** Find reachable accounts & decision-makers with buying authority across chosen cities, states, local drive-time tiers, or the entire US.

---

## 2. When Modifying Engine Code (`src/` or `tests/`)

**Always read `AGENTS.md`, `docs/SPEC.md`, and `docs/ECONOMIC_FRAMEWORK.md` in full before modifying engine code.**

- **Parameterized Two-Repo Design:** Keep `src/` 100% operator-agnostic and location-agnostic (no personal operator name, city, or state hardcoded in `src/`). All operator identity, skills, offerings, geography (`geography_mode`, `target_states`, `target_cities`, `home_city`/`home_state`/`cbsa_code`, Tier 1–3 cities), local associations, SQLite runtime DB, and Git-synced `state/*.jsonl` + `briefs/*.md` live inside `SCOPE_WORKSPACE_DIR` (`./workspace` by default, or an external private repo such as `../opportunity_scope_<yourname>`).
- **Zero Approval Queues:** Validated research runs upsert directly into SQLite and export deterministic `state/*.jsonl` + `briefs/*.md` automatically.
- **Sacred Operator Edits:** Never overwrite fields or notes where `operator_locked = 1`.
- **Dynamic Prompt Assembly:** Inject `<operator_context>`, `<geography_context>`, and `<adaptive_memory>` (`src/codex/promptContext.ts` + `src/codex/memory.ts`) into playbooks so the engine adapts to any business model and any US geography.
- **Multi-Agent CLI Adapter (`claude`, `codex` & `agy`):** Support headless structured JSON schema runs via Claude Code (`claude -p --output-format stream-json --verbose --json-schema <schema> --effort <level> --tools WebSearch,WebFetch,Read,Glob,Grep --permission-mode dontAsk --strict-mcp-config --setting-sources '' --disable-slash-commands --no-session-persistence`) OpenAI Codex CLI (`codex exec --output-schema <path>`), and Google Antigravity CLI (`agy --output-format stream-json --json-schema <path> --disable-slash-commands --sandbox --settings <run-only permissions> -p <prompt>`), chosen by `SCOPE_AGENT_PROVIDER`, with session resumption for copilot threads.
- **Bounded Testing:** Maintain **only** the 5 deterministic test files in `docs/SPEC.md` Section 9 (`tests/scoring.test.ts`, `tests/upsert-provenance.test.ts`, `tests/claude-adapter.test.ts`, `tests/api-workflow.test.ts`, `tests/e2e/smoke.pw.ts`). Never build an AI evaluation gym.
