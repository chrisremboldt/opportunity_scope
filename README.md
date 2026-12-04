# Opportunity Scope

Local-first market intelligence, ecosystem profit-pool mapping, and B2B lead discovery engine—powered on your own machine by **Claude Code (`claude`)**, **OpenAI Codex CLI (`codex`)**, or **Google Antigravity CLI (`agy`)**.

Opportunity Scope separates realized customer cash flow from growth hype and guides startups, founders, and independent operators through a **3-step lead-generation workflow**—while keeping your strategy, target accounts, contacts, and notes 100% private on your local disk (or in your own private Git repo).

---

## How Opportunity Scope Generates Leads (The 3-Step Workflow)

Instead of scraping noisy cold lists at random, Opportunity Scope works top-down from verified economic health to reachable decision-makers:

1. **Step 1 — Discover Which Industry Areas Are Thriving**
   Pulls official **US Census County Business Patterns (CBP)** establishment and payroll density alongside BLS/BEA/QFR/SEC realized revenue growth, operating margins, and funded customer backlogs—separating real operating cash flow from long-range forecasts or investor hype.
2. **Step 2 — Map Who Serves Those Industries (and Who Serves *Those* Companies)**
   Traces the full value chain upstream and downstream—mapping companies inside thriving sectors, **vendors/suppliers/contractors serving them**, and **companies serving *those* suppliers**—to pinpoint buyer segments with urgent bottlenecks, pricing power, and budget.
3. **Step 3 — Find Reachable Companies & Decision-Makers**
   Identifies concrete target accounts and budget-holding decision-makers (screening out locked branch offices without purchasing authority), tailored to your deal size, ideal headcount/revenue band, and geographic reach:
   - **State-by-state** (e.g., `NC`, or `NC, SC, VA`)
   - **Specific US cities/metros** (e.g., `Raleigh, NC; Charlotte, NC; Atlanta, GA`)
   - **Entire United States** (nationwide search for remote/SaaS teams)
   - **Local drive-time tiers** (45 / 90 / 240-minute rings around a home ZIP)

---

## Quickstart (Recommended): Set Up with Your Coding Agent

Open this folder in **Claude Code, OpenAI Codex, Cursor, Windsurf, Gemini CLI, or Antigravity** and paste:

```text
Set up Opportunity Scope for my business following docs/AGENT_SETUP.md.
```

Your coding agent will automatically:
1. Check **Bun (`>= 1.3`)**, install dependencies, detect your logged-in agent CLI (`claude`, `codex`, or `agy`), and configure `.env` (including optional free `CENSUS_API_KEY` signup at https://api.census.gov/data/key_signup.html).
2. Run a structured **2-part Operator Discovery Interview** (what you sell, contract sizes, ideal buyer headcount/titles, target industries & value-chain angle, geographic scope, and warm vs. outbound reachability).
3. Write your tailored `workspace/pack/*`, verify the database, launch Opportunity Scope locally, wire up the **Opportunity Scope MCP server + CLI + skill**, and offer to kick off **Step 1 (Industry Scan)**.

See **[`docs/AGENT_SETUP.md`](./docs/AGENT_SETUP.md)** for the complete setup & interview playbook.

### Which agents can run the research

Any of the agents above can do the setup. The research itself (scan, deep dive, hunt) is run by a command-line agent on your machine, and it must be one of these three, installed and signed in:

| Runner | Command | Sign in | `.env` |
|---|---|---|---|
| Claude Code | `claude` | `claude login` or `ANTHROPIC_API_KEY` | `SCOPE_AGENT_PROVIDER=claude` |
| OpenAI Codex CLI | `codex` | `codex login` or `CODEX_API_KEY` | `SCOPE_AGENT_PROVIDER=codex` |
| Google Antigravity CLI | `agy` | run `agy` once and sign in (it picks up an existing Antigravity app sign-in) | `SCOPE_AGENT_PROVIDER=antigravity` |

With `SCOPE_AGENT_PROVIDER=auto` (the default), Opportunity Scope uses whichever one is installed and signed in, checking in that order. The Antigravity desktop app does not include `agy`: install the CLI separately ([instructions](https://antigravity.google/docs/install?tab=cli)). Cursor and Windsurf users need one of the three CLIs installed alongside their editor.

Notes for Antigravity:

- **Permissions:** each research run passes its own run-only settings that deny shell commands and file writes. Nothing is saved to your Antigravity settings.
- **Sourcing:** in a background run, Antigravity gives the model web search but no page-reading tool, so research is built from search results and their citations. Expect thinner source excerpts than with Claude Code.
- **Usage limits:** `agy usage` shows what is left of each allowance. If one model family is used up, set `AGY_MODEL` in `.env` to a model from `agy models` that still has allowance.

---

## What Information You Enter

Whether you set up through your coding agent, the browser **Onboarding Wizard**, or the **Profile & weights** drawer, Opportunity Scope parameterizes every prompt and score around:

| Input | Why It Matters |
|---|---|
| **What you build/sell & concrete offerings** | Matches your product, pilot, or service (and contract floor/target USD) against real value-chain bottlenecks. |
| **Ideal buyer size & ownership** | Filters and scores companies by employee count (`min`–`max`), revenue band, owner-led preference, and decision-maker titles. |
| **Starting industries & value-chain layer** | Starts from 25 US sectors + any custom verticals/NAICS codes you add—evaluating end-markets, companies serving them, or vendors serving *those* companies. |
| **Geographic scope (`geography_mode`)** | Focuses Step 3 hunts on **states** (`NC, SC, VA`), **cities** (`Raleigh, NC; Charlotte, NC`), **nationwide US**, or **local drive-time tiers**. |
| **Reachability mode (`allow_cold_outreach`)** | Choose **outbound + warm** (recommended for startups) or **strictly warm intros / in-person events**. |
| **Operator thesis (`operator_thesis.md`)** | Captures warm contacts, trade associations, strong-fit signals, and explicit sectors or buyer types to skip. |

---

## Alternative: Manual Browser Setup

1. Install [Bun](https://bun.sh) (`>= 1.3`) and authenticate one research runner: Claude Code (`claude login` / `ANTHROPIC_API_KEY`), Codex CLI (`codex login` / `CODEX_API_KEY`), or Antigravity CLI (run `agy` once and sign in).
2. Install dependencies and start the workspace:
   ```bash
   cp -n .env.example .env
   bun install
   bun dev
   ```
   *(Optional: add a free `CENSUS_API_KEY` from https://api.census.gov/data/key_signup.html to `.env` for official Census establishment & payroll counts.)*
3. Open **http://127.0.0.1:5173** (API runs on `http://127.0.0.1:4310`; for single-port production mode run `bun run build && bun start` and open `http://127.0.0.1:4310`).
4. Complete the **Onboarding Wizard** in the browser—choose your **Geographic scope**, deal size, buyer headcount bounds, and background—and click **Build my workspace**.

---

## Pluggable Two-Repo Architecture & Private Workspace Git Sync

| Layer | Location | Shared or Private? |
|---|---|---|
| **Engine Repo (`opportunity_scope`)** | This repository | **100% Shareable.** Zero personal identity, company, or location hardcoded in `src/`. |
| **Workspace (`SCOPE_WORKSPACE_DIR`)** | `./workspace` (git-ignored default) **or** a sibling private repo (`../opportunity_scope_<yourname>`) | **100% Private.** Stores `pack/*.json`, `pack/operator_thesis.md`, SQLite DB, git-diffable `state/*.jsonl`, and readable Markdown dossiers (`briefs/TODAY.md`, `briefs/pursuits/*.md`). |

To sync your workspace to a private Git repository:
1. Create a private Git repo alongside this folder (e.g., `../opportunity_scope_acme`) and set `SCOPE_WORKSPACE_DIR=../opportunity_scope_acme` in `.env`.
2. Every research run, field note, score override, and dossier edit exports deterministic `state/*.jsonl` and `briefs/*.md`. Click **Commit & push workspace** in **Profile & weights** anytime to push updates to your private remote.

---

## Operating via Web UI, CLI, or MCP

All three interfaces share the exact same local SQLite database and workspace pack:

- **Web UI (`http://127.0.0.1:5173`):**
  - **Briefing:** Live 3-step lead funnel status, ranked handshake pursuits, upcoming industry events, and due follow-ups.
  - **Macro & Profit Pools:** Growth × financial health plot, `+ Add custom industry`, and per-industry 3-step research controls (*Scan* → *Deep dive & value chain* → *Find opportunities*).
  - **Pursuits:** Unified single-page dossiers with decision-makers, buying authority checks, warm/outbound paths, disconfirming evidence, private notes, and `Ask Scope` red-teaming.
  - **Command Omnibar (`Cmd+K`):** Dispatch custom research missions or paste messy meeting/call notes for automatic enrichment.
- **CLI (`bun run scope`):**
  ```bash
  bun run scope status                  # Check workspace, geography, and agent health
  bun run scope industries              # List industries & 3-step research coverage
  bun run scope add-industry --name "Industrial Distributors" --naics "423610,423830"
  bun run scope scan                    # Step 1: Census + macro industry scan
  bun run scope deep-dive <industry>    # Step 2: Value-chain & ecosystem profit pools
  bun run scope hunt [industry]         # Step 3: Find reachable companies & buyers
  bun run scope pursuits                # List ranked target companies
  bun run scope dossier <company-id>    # Read full Markdown company dossier
  bun run scope note "Met VP Ops..."    # Capture & enrich a firsthand note
  bun run scope briefing                # Print today's briefing
  ```
- **MCP Server (`bun run mcp` / `.mcp.json`):**
  Exposes `scope_status`, `scope_configure_pack`, `scope_list_industries`, `scope_add_industry`, `scope_trigger_run`, `scope_get_runs`, `scope_list_pursuits`, `scope_get_dossier`, and `scope_today_briefing` directly to Claude Code, Codex, Antigravity, Cursor, and any MCP client.

> **Privacy & Safety:** Research outputs write directly to your local workspace; operator edits and private notes (`operator_locked = 1`) are never overwritten by future AI runs. Opportunity Scope performs research only and **never** sends autonomous outreach.

---

## Developer Verification

```bash
bun run typecheck
bun test
bun run build
bun run test:e2e
```

For architectural invariants and engine contribution rules, read [`AGENTS.md`](./AGENTS.md), [`docs/SPEC.md`](./docs/SPEC.md), and [`docs/ECONOMIC_FRAMEWORK.md`](./docs/ECONOMIC_FRAMEWORK.md).

---

## License

Apache License 2.0. See [`LICENSE`](./LICENSE).
