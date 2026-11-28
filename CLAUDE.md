# CLAUDE.md — Project Instructions for Opportunity Scope

**Always read `AGENTS.md`, `docs/SPEC.md`, and `docs/ECONOMIC_FRAMEWORK.md` in full before writing code.**

## Core Guardrails

- **Parameterized Two-Repo Design:** Keep `src/` 100% operator-agnostic and location-agnostic (no operator name, city, or state may appear in `src/`). All operator identity, skills, offerings, home city/state/CBSA, local associations, SQLite runtime DB, and Git-synced `state/*.jsonl` + `briefs/*.md` live inside `SCOPE_WORKSPACE_DIR` (`./workspace` by default, or an external private repo such as `../opportunity_scope_<yourname>`).
- **Zero Approval Queues:** Validated Claude runs upsert directly into SQLite and export deterministic `state/*.jsonl` + `briefs/*.md` automatically.
- **Sacred Operator Edits:** Never overwrite fields or notes where `operator_locked = 1`.
- **Dynamic Prompt Assembly:** Inject `<operator_context>`, `<geography_context>`, and `<adaptive_memory>` (`src/codex/promptContext.ts` + `src/codex/memory.ts`) into every playbook so the tool adapts to any profession and any U.S. metro.
- **Claude Code CLI:** Use `claude -p --output-format stream-json --verbose --json-schema <schema> --effort <level> --tools WebSearch,WebFetch,Read,Glob,Grep --permission-mode dontAsk --strict-mcp-config --setting-sources '' --disable-slash-commands --no-session-persistence` with the prompt on stdin; copilot threads drop `--no-session-persistence` and add `--resume <session_id>`. The final `result` event carries `structured_output`.
- **Bounded Testing:** Implement **only** the 5 deterministic test files in `docs/SPEC.md` Section 9. Never build an AI evaluation gym.
