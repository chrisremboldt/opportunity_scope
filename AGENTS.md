# AGENTS.md — Autonomous Builder Instructions for Opportunity Scope

Read this file completely before planning, scaffolding, writing code, or authoring prompts in this repository.

## 1. Where to Look First (Source-of-Truth Map)

| File | Purpose | When to Read |
|---|---|---|
| `AGENTS.md` (this file) | Two-repo pluggable architecture, non-negotiable guardrails, Claude Code CLI flags, and bounded test rules | **Always read first** |
| `docs/SPEC.md` | **Authoritative v3 Engineering Specification** — parameterized schema, `SCOPE_WORKSPACE_DIR` pack/state sync, scoring math, 8 Claude playbooks, API routes, 3-zoom UI + Unified Dossier + Onboarding Wizard, and Milestones 1–5 | **Read in full before writing any code** |
| `docs/ECONOMIC_FRAMEWORK.md` | Universal economic reasoning (growth vs. financial health, funded backlogs, profit pools, local HQ vs. branch authority) | **Read before authoring Claude playbook prompts, scoring logic, or UI copy** |
| `docs/BUILD_PROMPT.md` | Copy-pasteable "goal march" kickoff prompt for executing Milestones 1–5 end-to-end | Reference when launching or resuming the build |

---

## 2. Two-Repo Pluggable Architecture (CRITICAL)

**Opportunity Scope (`opportunity_scope`) is a shareable, operator-agnostic engine.** It is designed so anyone—an engineer, an operations or healthcare consultant, a designer, a spouse with a completely different skill set, or a friend in another state—can clone this repository and run it with *their* own skills, offerings, and home geography.

1. **Zero Hardcoded Personal or City Specifics in `src/`:**
   - Never hardcode a city, state, CBSA code, profession, industry, or software-only assumption inside `src/`.
   - Every prompt, UI label, and Census MSA lookup reads dynamically from the active **Workspace Directory** (`SCOPE_WORKSPACE_DIR`, configured in `.env` and defaulting to `./workspace`).
2. **External Personal Workspace Repo Support (`SCOPE_WORKSPACE_DIR`):**
   - When `.env` sets `SCOPE_WORKSPACE_DIR=../opportunity_scope_<name>` (a separate private Git repo), all personal configuration (`pack/profile.json`, `pack/capabilities.json`, `pack/offerings.json`, `pack/local_orgs.json`, `pack/operator_thesis.md`), deterministic table exports (`state/*.jsonl`), readable Markdown briefs (`briefs/TODAY.md`, `briefs/pursuits/*.md`), source excerpts (`excerpts/`), and the local SQLite database (`db/opportunity_scope.sqlite`) live inside that external directory.
   - When a brand-new user clones `opportunity_scope` without an existing workspace pack, the app renders a **60-Second Onboarding Wizard** (`onboardingBootstrap` playbook) that turns their city/state/ZIP + short background blurb into a complete personalized `pack/` automatically.

---

## 3. Non-Negotiable Product & Architectural Rules

1. **ZERO Approval Queues / ZERO Staging Inboxes:**
   - Do **not** build an `ImportCandidate` staging table or human approval gate. Validated Claude outputs upsert directly and idempotently into SQLite and auto-export to `<WORKSPACE_DIR>/state/*.jsonl` + `briefs/*.md`.
2. **Operator Edits Are Sacred (`operator_locked = 1`):**
   - Manual edits, score overrides, pins/dismissals, `operator_notes`, and `private_notes` set `operator_locked = 1` and are **never** overwritten by subsequent AI runs.
3. **Compounding Adaptive Memory (`src/codex/memory.ts`) & Dynamic Context (`src/codex/promptContext.ts`):**
   - Discovery and enrichment inject `<operator_context>` (skills, offerings, capacity), `<operator_hypotheses>` (optional `operator_thesis.md`), `<geography_context>` (home city/state, CBSA, Tier 1–3 cities and drive radii), and `<adaptive_memory>` (confirmed wins/pins and dismissals/rejections). Macro scans use geography and industry scope for an independent economic assessment.
4. **Economic & Epistemic Honesty:**
   - Separate realized actuals from forecasts; separate growth from financial health/margins; cap `decision_maker_access <= 2` on `branch_no_authority` facilities; keep unknown private-company financials `null` (reducing `coverage` rather than substituting `0` or `3`).
   - Only `cash_collected` events count as collected cash, and `spendable_bd_budget_usd` is strictly operator-controlled.
5. **3-Zoom-Level UI + Unified Pursuit Dossier + Universal Omnibar:**
   - Implement the 4 zoom views (`Briefing (Today)`, `Macro & Profit Pools`, `Pursuits` with single-page `PursuitDossier.tsx`, `Events & Network`), `OnboardingWizard.tsx` (when uninitialized), and `CommandOmnibar.tsx` (`Cmd+K` routing both freeform `customMission` dispatches and messy firsthand `noteCaptureEnrich` notes into SQLite).
6. **Autonomous Research Only — Zero Autonomous Outreach:**
   - Never send emails, messages, or calendar invites automatically.

---

## 4. Local Environment & Claude Code CLI Mechanics

- **Locked Stack:** Bun (`>= 1.3`) + TypeScript (`strict: true`) + Hono + `bun:sqlite` (`WAL` + `FTS5`) + Drizzle ORM + React 19 + Vite + Tailwind CSS v4 + the locally installed Claude Code CLI (`claude`, authenticated with `claude login` or `ANTHROPIC_API_KEY`).
- **Claude CLI Flags:** Research runs are headless, web-search-enabled, read-only and isolated from user settings, MCP servers and skills:
  ```bash
  <claude_bin> -p \
    --output-format stream-json --verbose \
    --json-schema '<strict JSON schema>' \
    --effort high \
    --tools WebSearch,WebFetch,Read,Glob,Grep --allowedTools WebSearch,WebFetch,Read,Glob,Grep \
    --permission-mode dontAsk \
    --strict-mcp-config --setting-sources '' --disable-slash-commands \
    --no-session-persistence
  ```
  Pipe the prompt over `stdin` and close `stdin` immediately. The run's cwd is the workspace directory. The final `{"type":"result"}` stream event carries `structured_output` and `usage`. Copilot threads omit `--no-session-persistence` and continue with `--resume <session_id>` (taken from the `system`/`init` event).

---

## 5. Anti-Bloat Testing & Verification Rules

**DO NOT build an AI evaluation gym, prompt benchmark suite, snapshot farm, or dozens of React unit tests.** Implement **only** the **5 deterministic test suites** specified in `docs/SPEC.md` Section 9:
1. `tests/scoring.test.ts`
2. `tests/upsert-provenance.test.ts` *(includes multi-operator pack parameterization + `state/*.jsonl` hydration tests)*
3. `tests/claude-adapter.test.ts` *(uses `tests/fixtures/fake-claude.sh` + checks real local `claude --version`)*
4. `tests/api-workflow.test.ts` *(includes `POST /api/workspace/git-sync` test on a temp git workspace)*
5. `tests/e2e/smoke.pw.ts` *(single Playwright browser flow)*
