# Opportunity Scope

Local-first autonomous market intelligence, profit-pool mapping, and handshake discovery engine—powered locally by the Claude Code CLI (`claude`).

**Opportunity Scope is built with interchangeable operator & geographic packs** so anyone—across any profession, skill set, or city/state—can clone this engine repository and run it against their own strengths and local market, while keeping their personal profile, contacts, notes, and accumulated research inside a separate git-ignored folder or their own private Workspace Git repository.

---

## How the Pluggable Workspace Architecture Works

| Layer | Where It Lives | Shared or Private? |
|---|---|---|
| **1. Engine Repo (`opportunity_scope`)** | This repository | **Shareable** with spouse, friends, or peers in any profession or U.S. state. Zero personal bio or city specifics hardcoded. |
| **2. Workspace Directory (`SCOPE_WORKSPACE_DIR`)** | `./workspace` (default, git-ignored) **or** a sibling private repo (e.g., `../opportunity_scope_<yourname>`) | **100% Private to each user.** Holds `pack/*.json` (your skills, offers, home city/CBSA, local orgs), runtime SQLite DB, git-diffable `state/*.jsonl`, and readable Markdown dossiers (`briefs/TODAY.md`, `briefs/pursuits/*.md`). |

### Setup Option A — Fresh Clone for a Spouse or Friend (60-Second Onboarding)

1. Install Bun 1.3 or newer, clone `opportunity_scope`, run `bun install`, and run `bun dev` (install Claude Code and authenticate with `claude login`, or set `ANTHROPIC_API_KEY`, for research). Open http://127.0.0.1:5173.
2. Leave `.env` unset (it defaults to `./workspace`).
3. On first open, the **Onboarding Wizard** asks for your Name, City/State/ZIP, target engagement size, and a short paragraph about your skills/background—then Claude automatically builds your custom `workspace/pack/*.json`, maps surrounding drive-time cities & Census MSA code, scouts local associations, and launches your personalized Briefing.

### Setup Option B — Two-Repo Power Setup (Syncing Your Work to a Private Repo)

1. Create your own private workspace repo alongside this folder (e.g., `../opportunity_scope_<yourname>`).
2. Copy `.env.example` to `.env` and set:
   ```ini
   SCOPE_WORKSPACE_DIR=../opportunity_scope_<yourname>
   ```
3. Every research run, messy field note, dossier update, and score change automatically updates `<SCOPE_WORKSPACE_DIR>/state/*.jsonl` and `<SCOPE_WORKSPACE_DIR>/briefs/*.md`, and the **Workspace Sync** button in the top bar commits & pushes your latest intelligence straight to your private repo (readable anytime on GitHub Mobile).

---

## Running and verifying

`bun dev` runs the API on `127.0.0.1:4310` and the development UI on `127.0.0.1:5173`. The API stays up during source edits so in-flight research can finish. Run `bun run build` followed by `bun start` to serve the built UI from the API. Set `PORT` for the API port, `CLAUDE_BIN` to choose a Claude Code executable, and `CLAUDE_MODEL` to pin a model. Restart the API manually after server code changes. Set `CENSUS_API_KEY` to include County Business Patterns establishment counts in Macro Radar. A new workspace can load the example pack or use the onboarding research run.

Use `bun run typecheck`, `bun test`, `bun run build`, and `bun run test:e2e` to verify changes. Research requires a working Claude Code login and network access. Records produced by research are written directly to the workspace; review evidence and counterevidence in the dossier. Private notes and operator edits are protected from subsequent research. The app does not send outreach.

The workspace database, runs, and backups are local runtime artifacts. Track only the pack, JSONL state, Markdown briefs, and excerpts in a private workspace repository. Workspace sync commits those paths and pushes when requested; ensure the remote is private before using it.

---

## Instructions for Coding Agents

Read these documents in order before writing code:

1. **[`AGENTS.md`](./AGENTS.md)** — Mandatory two-repo parameterization rules, architectural invariants, Claude Code CLI flags, and anti-bloat test rules.
2. **[`docs/SPEC.md`](./docs/SPEC.md)** — Complete v3 Engineering Specification.
3. **[`docs/ECONOMIC_FRAMEWORK.md`](./docs/ECONOMIC_FRAMEWORK.md)** — Universal economic reasoning and analytical safeguards.
4. **[`docs/BUILD_PROMPT.md`](./docs/BUILD_PROMPT.md)** — Copy-paste kickoff prompt for executing the Milestone 1–5 goal-march build.

---

## License

Apache License 2.0. See [`LICENSE`](./LICENSE).
