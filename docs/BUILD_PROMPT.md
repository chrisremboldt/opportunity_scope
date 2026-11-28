# Goal-March Build Prompt

Copy and paste the prompt below into an autonomous coding agent (Cursor Agent, Codex CLI, or Claude Code) opened in the repository root to execute the full v3 build end-to-end.

---

```text
Read `AGENTS.md`, `docs/SPEC.md`, and `docs/ECONOMIC_FRAMEWORK.md` in full before writing any code. Also inspect `profiles/default-us-industries.json`, `profiles/example-template/`, and `.env.example` (plus the `pack/` directory of any workspace that `.env` `SCOPE_WORKSPACE_DIR` points to).

Execute the complete Milestone 1 through Milestone 5 "goal march" in `docs/SPEC.md` end-to-end inside this repository until every Definition of Done check passes:

1. Build on the locked stack: Bun + TypeScript (`strict: true`) + Hono + `bun:sqlite` (`WAL` + `FTS5`) + Drizzle ORM + React 19 + Vite + Tailwind CSS v4 + TanStack Query + local Claude Code CLI (`claude -p --output-format stream-json --verbose --json-schema <schema> --effort <level> --tools WebSearch,WebFetch,Read,Glob,Grep --permission-mode dontAsk --strict-mcp-config --setting-sources '' --disable-slash-commands --no-session-persistence`).
2. Keep the engine 100% operator-agnostic and location-agnostic (no operator name, city, or state may appear in `src/`). Load all operator identity, multi-discipline capabilities/offerings, home city/state/ZIP/CBSA, Tier 1–3 submarkets, and thesis notes dynamically from `SCOPE_WORKSPACE_DIR`, auto-exporting sorted `<WORKSPACE_DIR>/state/*.jsonl` and `<WORKSPACE_DIR>/briefs/*.md` after mutations + supporting 1-click Git commit/push (`POST /api/workspace/git-sync`) and first-run `OnboardingWizard` (`onboardingBootstrap`) for new users without a workspace pack.
3. Enforce zero approval queues, sacred operator locks (`operator_locked = 1`), adaptive win/dismissal memory (`src/codex/memory.ts`), dynamic prompt context (`src/codex/promptContext.ts`), and deterministic unknown-aware scoring (`score` + `coverage %`).
4. Implement the 3-zoom-level workbench (`Briefing (Today)`, `Macro & Profit Pools`, `Pursuits` with single-page `PursuitDossier.tsx`, `Events & Network`), `CommandOmnibar` (`Cmd+K` supporting both `customMission` and `noteCaptureEnrich`), and utility drawers (`EvidenceDrawer`, `CashLedgerDrawer`, `ProfileSettingsDrawer`, `CopilotDrawer`).
5. Strictly obey the Anti-Bloat Testing Directive: build ONLY the 5 deterministic test suites in `docs/SPEC.md` Section 9 (`tests/scoring.test.ts`, `tests/upsert-provenance.test.ts`, `tests/claude-adapter.test.ts`, `tests/api-workflow.test.ts`, `tests/e2e/smoke.pw.ts`). Do NOT build an AI evaluation gym.
6. Verify `bun run typecheck`, `bun test`, `bun run build`, and `bun run test:e2e` all exit `0`. Finally, if `claude auth status` reports a login or `ANTHROPIC_API_KEY` is set, run one live local discovery batch against the configured `SCOPE_WORKSPACE_DIR` to verify real web citations, Unified Pursuit Dossier rendering, and automatic `state/*.jsonl` + `briefs/*.md` export.
```
