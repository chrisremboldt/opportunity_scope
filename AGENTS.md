# AGENTS.md — Instructions for Opportunity Scope

Read this file first—whether you are **setting up and operating Opportunity Scope** for a founder/operator or **modifying engine code** in this repository.

---

## 1. Operator Setup, Onboarding Interview & Lead-Gen Operations (START HERE FOR USERS)

If the human is asking to **install, set up, configure, onboard, or run Opportunity Scope** for their startup or business—or asking to discover thriving industries, map ecosystems, or find B2B leads:

1. **Follow [`docs/AGENT_SETUP.md`](./docs/AGENT_SETUP.md) step by step** (and load `.agents/skills/opportunity-scope/SKILL.md` or `.claude/skills/opportunity-scope/SKILL.md` when supported).
2. **Always interview the human before generating `workspace/pack/*`:** Do **not** invent products, deal sizes, buyer size bands, industries, or target states/cities on your own. Run the friendly 2-part **Operator Discovery Interview** in `docs/AGENT_SETUP.md`:
   - *Part 1:* Name & company, what they build/sell, concrete offerings & contract sizes (`min_engagement_usd`, `target_engagement_usd`), ideal buyer employee/revenue band, owner-led preference, and decision-maker titles.
   - *Part 2:* Target industries (and whether they sell *into* those industries, to companies *serving* those industries, or to companies *serving those vendors*), `geography_mode` (`states`, `cities`, `us_national`, or `local_tiers`), and `allow_cold_outreach` (`true` for outbound + warm, `false` for warm-only), plus warm contacts/associations/exclusions.
3. **Configure, launch locally & wire into the coding agent:**
   - Configure `.env` (`SCOPE_AGENT_PROVIDER` = `claude` | `codex` | `antigravity` | `auto`, optional `SCOPE_WORKSPACE_DIR`, and free `CENSUS_API_KEY` from `https://api.census.gov/data/key_signup.html`).
   - Apply the pack with `bun run scope apply-pack` (or MCP tool `scope_configure_pack`) and verify with `bun run scope status`.
   - Start the app locally (`bun dev` or `bun run build && bun start`), confirm `http://127.0.0.1:4310/api/runs/health` returns HTTP 200, and wire MCP (`src/mcp/server.ts` / `.mcp.json`) + CLI (`bun run scope`).
4. **Guide the 3-Step Lead-Generation Workflow:**
   - **Step 1 — Discover thriving industries (`bun run scope scan` / `macroScan`):** Pull US Census County Business Patterns density + realized revenue growth, operating margins, and funded customer backlogs.
   - **Step 2 — Map ecosystem / "who serves whom" (`bun run scope deep-dive <industry>` / `industryDeepDive`):** Trace value-chain profit pools—companies serving thriving industries and companies serving *those* companies.
   - **Step 3 — Find reachable accounts & decision-makers (`bun run scope hunt [industry]` / `localMarketHunt`):** Screen buying authority, headcount/revenue fit, and warm or outbound paths across chosen cities, states, local drive-time tiers, or the entire US.

---

## 2. Source-of-Truth Map

| File | Purpose | When to Read |
|---|---|---|
| [`docs/AGENT_SETUP.md`](./docs/AGENT_SETUP.md) | Step-by-step operator installation, 2-part discovery interview, pack schema, local server launch, and MCP/CLI wiring | **Whenever setting up, configuring, or operating Opportunity Scope** |
| `AGENTS.md` (this file) | Operator onboarding priority + two-repo pluggable architecture, engine guardrails, CLI adapter flags, and bounded test rules | **Always read first** |
| [`docs/SPEC.md`](./docs/SPEC.md) | Authoritative Engineering Specification — parameterized schema, `SCOPE_WORKSPACE_DIR` pack/state sync, scoring math, playbooks, API routes, and UI | **Read before modifying `src/` or `tests/`** |
| [`docs/ECONOMIC_FRAMEWORK.md`](./docs/ECONOMIC_FRAMEWORK.md) | Universal economic reasoning (realized growth vs. financial health, funded backlogs, profit pools, HQ vs. branch buying authority) | **Read before authoring playbook prompts, scoring logic, or UI copy** |

---

## 3. When Modifying Engine Code (`src/` or `tests/`)

### Two-Repo Pluggable Architecture (CRITICAL)

**Opportunity Scope (`opportunity_scope`) is a shareable, operator-agnostic engine.** Anyone—a B2B startup founder in North Carolina, an operations or healthcare advisor, or an engineering consultant in any state—can clone this repository and run it with *their* offerings, buyer profile, and geographic scope.

1. **Zero Hardcoded Personal or City Specifics in `src/`:**
   - Never hardcode a personal bio, city, state, CBSA code, profession, or single-vertical assumption inside `src/`.
   - Every prompt, UI label, and Census lookup reads dynamically from the active **Workspace Directory** (`SCOPE_WORKSPACE_DIR`, configured in `.env` and defaulting to `./workspace`).
2. **External Personal Workspace Repo Support (`SCOPE_WORKSPACE_DIR`):**
   - When `.env` sets `SCOPE_WORKSPACE_DIR=../opportunity_scope_<name>` (a separate private Git repo), all personal configuration (`pack/profile.json`, `pack/capabilities.json`, `pack/offerings.json`, `pack/industries.json`, `pack/local_orgs.json`, `pack/operator_thesis.md`), deterministic table exports (`state/*.jsonl`), readable Markdown briefs (`briefs/TODAY.md`, `briefs/pursuits/*.md`), source excerpts (`excerpts/`), and the local SQLite database (`db/opportunity_scope.sqlite`) live inside that external directory.

### Non-Negotiable Product & Architectural Guardrails

1. **ZERO Approval Queues / ZERO Staging Inboxes:**
   - Validated agent outputs upsert directly and idempotently into SQLite and auto-export to `<WORKSPACE_DIR>/state/*.jsonl` + `briefs/*.md`.
2. **Operator Edits Are Sacred (`operator_locked = 1`):**
   - Manual edits, score overrides, pins/dismissals, `operator_notes`, and `private_notes` set `operator_locked = 1` and are **never** overwritten by subsequent AI runs.
3. **Compounding Adaptive Memory (`src/codex/memory.ts`) & Dynamic Context (`src/codex/promptContext.ts`):**
   - Discovery and enrichment inject `<operator_context>` (skills, offerings, capacity, buyer size/reachability bounds), `<operator_hypotheses>` (`operator_thesis.md`), `<geography_context>` (`geography_mode`, `target_states`, `target_cities`, `home_city`/`home_state`/`cbsa_code`, Tier 1–3 cities), and `<adaptive_memory>` (confirmed wins/pins and dismissals/rejections).
4. **Economic & Epistemic Honesty:**
   - Separate realized actuals from forecasts; separate growth from financial health/margins; cap `decision_maker_access <= 2` on `branch_no_authority` facilities; keep unknown private-company financials `null` (reducing `coverage` rather than substituting `0` or `3`).
   - Only `cash_collected` events count as collected cash, and `spendable_bd_budget_usd` is strictly operator-controlled.
5. **3-Zoom-Level UI + Unified Pursuit Dossier + Universal Omnibar:**
   - Preserve the 4 zoom views (`Briefing`, `Macro & Profit Pools`, `Pursuits` with `PursuitDossier.tsx`, `Events & Network`), `OnboardingWizard.tsx` (when uninitialized), and `CommandOmnibar.tsx` (`Cmd+K`).
6. **Autonomous Research Only — Zero Autonomous Outreach:**
   - Never send emails, messages, or calendar invites automatically.

### Local Environment & Multi-Agent CLI Mechanics

- **Locked Stack:** Bun (`>= 1.3`) + TypeScript (`strict: true`) + Hono + `bun:sqlite` (`WAL` + `FTS5`) + Drizzle ORM + React 19 + Vite + Tailwind CSS v4 + locally installed **Claude Code (`claude`)**, **OpenAI Codex CLI (`codex`)**, or **Google Antigravity CLI (`agy`)** (`SCOPE_AGENT_PROVIDER=auto|claude|codex|antigravity`).
- **Headless Research Adapter (`src/codex/adapter.ts`):**
  - **Claude Code:** `claude -p --output-format stream-json --verbose --json-schema <schema> --effort <level> --tools WebSearch,WebFetch,Read,Glob,Grep --allowedTools WebSearch,WebFetch,Read,Glob,Grep --permission-mode dontAsk --strict-mcp-config --setting-sources '' --disable-slash-commands --no-session-persistence` (with `--resume <session_id>` and session persistence enabled for copilot threads).
  - **Codex CLI:** Headless structured schema execution (`codex exec` with `--output-schema <schemaPath>` and web search enabled).
  - **Antigravity CLI:** `agy --output-format stream-json --json-schema <schemaPath> --disable-slash-commands --sandbox --settings <run-only permissions> -p <prompt>` (with `--conversation <id>` for copilot threads). The run-only permissions deny `command(*)` and `write_file(*)`. Never pass `--dangerously-skip-permissions`; a run whose web requests were all blocked is failed, not saved.

### Anti-Bloat Testing & Verification Rules

**DO NOT build an AI evaluation gym, prompt benchmark suite, snapshot farm, or extra `.test.ts` files.** Maintain **only** the **5 deterministic test suites** specified in `docs/SPEC.md` Section 9:
1. `tests/scoring.test.ts`
2. `tests/upsert-provenance.test.ts`
3. `tests/claude-adapter.test.ts`
4. `tests/api-workflow.test.ts`
5. `tests/e2e/smoke.pw.ts`
