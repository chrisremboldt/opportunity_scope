# Opportunity Scope — Coding Agent Setup & Operator Interview Playbook

Follow this playbook whenever a founder, startup team member, or independent operator asks you to **install, set up, configure, onboard, or run Opportunity Scope** for their business.

> **Golden Rule:** Never silently invent the operator's product, pricing, buyer profile, target industries, or geographic scope. Always conduct the **Operator Discovery Interview** (Step 2) with the human before writing `workspace/pack/*`.

---

## Overview: The 3-Step Lead-Generation Engine

Opportunity Scope helps a startup or independent operator generate high-conviction B2B leads in three evidence-backed stages:

1. **Step 1 — Discover thriving industry segments:** Combines official **US Census County Business Patterns (CBP)** establishment and payroll density with realized revenue growth, operating margins, and funded customer backlogs (separating real customer cash flow from investor hype or long-range forecasts).
2. **Step 2 — Map the ecosystem ("who serves whom"):** Traces value-chain profit pools upstream and downstream—mapping **companies serving thriving industries** and **companies serving *those* companies**—to isolate buyer segments with urgent, funded bottlenecks and pricing power.
3. **Step 3 — Find reachable companies & decision-makers:** Identifies specific accounts and decision-makers with real buying authority (filtering out locked branch offices) across **specific cities**, **state-by-state** (e.g., `NC, SC, VA`), **entire US (`us_national`)**, or **local drive-time tiers (`local_tiers`)**.

---

## Step 1: Check Prerequisites & Environment

Run these checks automatically before interviewing the operator:

1. **Verify Bun (`>= 1.3`) & dependencies:**
   ```bash
   bun --version
   bun install
   ```
   *(If `bun` is not installed, install it with `curl -fsSL https://bun.sh/install | bash` or ask permission first.)*

2. **Detect the active coding agent CLI & authentication:**
   Opportunity Scope runs autonomous web-research playbooks through **Claude Code (`claude`)**, **OpenAI Codex CLI (`codex`)**, or **Google Antigravity CLI (`agy`)**. One of the three must be installed and signed in on this machine, whichever agent is doing this setup:
   ```bash
   which claude && claude --version
   which codex && codex --version
   which agy && agy --version
   ```
   - For Claude Code: verify `claude auth status` shows logged in (or `ANTHROPIC_API_KEY` is set). If not logged in, ask the user to run `claude login`.
   - For Codex CLI: verify `codex login status` (or `CODEX_API_KEY` is set). If not logged in, ask the user to run `codex login`.
   - For Antigravity CLI: verify `agy models` lists models (there is no login-status command). If it reports `authentication required`, ask the user to run `agy` once in a terminal and sign in. The Antigravity desktop app does not include `agy`; if it is missing, ask permission, then install it per https://antigravity.google/docs/install?tab=cli (`curl -fsSL https://antigravity.google/cli/install.sh | bash` on macOS/Linux).
   - **Antigravity permissions and limits:** each research run passes run-only settings that deny shell commands and file writes, so nothing needs to change in the user's Antigravity settings. Never use `--dangerously-skip-permissions`. Run `agy usage` to check remaining allowance; if one model family is used up, set `AGY_MODEL` in `.env` to a model from `agy models` that still has some.
   - **If none of the three is installed, stop and tell the user.** Setup can finish without one, but every scan, deep dive, and hunt will fail until one is installed and signed in.
   - `bun run scope status` reports the runner Opportunity Scope will use and whether it is signed in.

3. **Initialize `.env`:**
   - If `.env` does not exist, copy `.env.example` to `.env`:
     ```bash
     cp -n .env.example .env
     ```
   - Set `SCOPE_AGENT_PROVIDER` in `.env` to the runner that matches the agent the user is working in, when its CLI is installed and signed in:
     - `SCOPE_AGENT_PROVIDER=claude` (the user works in Claude Code)
     - `SCOPE_AGENT_PROVIDER=codex` (the user works in Codex)
     - `SCOPE_AGENT_PROVIDER=antigravity` (the user works in Antigravity)
     - `SCOPE_AGENT_PROVIDER=auto` (otherwise: uses the first of Claude Code, Codex, Antigravity that is installed and signed in)

4. **Confirm Workspace Storage & Census API Key (briefly ask alongside Part 1 of the interview):**
   - **Workspace location (`SCOPE_WORKSPACE_DIR`):**
     - Default `./workspace` (git-ignored inside this repo — fastest standalone setup), **or**
     - Private sibling Git repo `SCOPE_WORKSPACE_DIR=../opportunity_scope_<theirname>` (keeps `pack/*.json`, `state/*.jsonl`, and Markdown briefs synced to their own private GitHub repo).
   - **US Census API Key (`CENSUS_API_KEY`):**
     - Highly recommended so Step 1 pulls official **Census County Business Patterns** establishment & payroll counts.
     - Free 30-second signup: `https://api.census.gov/data/key_signup.html`.
     - If they have one (or grab one now), write `CENSUS_API_KEY=...` to `.env`. If they want to add it later, continue without blocking setup.

---

## Step 2: Conduct the Operator Discovery Interview (MANDATORY)

Ask the human these questions conversationally in **two concise parts** (or together if they prefer a single message). **Wait for their answers before generating the workspace pack.**

### Part 1 — Your Startup / Business & Ideal Buyer

1. **Identity & What You Build/Sell:**
   - What is your name, your startup/company name, and in 2–4 sentences what product or service do you sell (plus your strongest technical, operational, or domain capabilities)?
2. **Offerings & Deal Economics:**
   - What are your 1–4 concrete commercial offerings (e.g., SaaS subscription/licensing, pilot/diagnostic sprint, custom implementation, managed retainer) and typical contract/ACV range (`min_engagement_usd`, `target_engagement_usd`)?
   - Optional: approximate monthly/quarterly business development budget (`spendable_bd_budget_usd`, e.g., `$500`–`$2,500` for events/travel, or `0`) and weekly hours available for BD/delivery (`weekly_hours_available`)?
3. **Ideal Customer Profile & Decision-Makers:**
   - What company size fits best—employee range (`target_buyer_employee_min`–`target_buyer_employee_max`, e.g., `20`–`500`) and/or revenue band (`target_buyer_revenue_min_usd`–`target_buyer_revenue_max_usd`)?
   - Do you prefer independent / founder- & owner-led businesses (`prefer_owner_led_buyers: true`), or PE-backed / mid-market / enterprise accounts too (`false`)?
   - Which decision-maker titles hold budget for you (e.g., Founder/CEO, COO/VP Ops, CTO/VP Engineering, CRO/VP Sales, CFO)?

### Part 2 — Target Industries, Geography & Reachability

4. **Starting Industries & Value-Chain Angle:**
   - Which industries or verticals do you want to evaluate first?
   - Crucially: do you sell **directly to companies in those industries**, to **companies serving those industries** (vendors, contractors, software/service providers), or to **companies serving *those* vendors**?
   - *(Tip: Opportunity Scope ships with 25 cross-economy US sectors, and we can add exact niche verticals—with NAICS codes—directly into `pack/industries.json` or via `bun run scope add-industry`.)*
5. **Geographic Scope (`geography_mode`):**
   How wide should Opportunity Scope search for reachable accounts?
   - `states` — **State-by-state** (e.g., `["NC"]` or `["NC", "SC", "VA"]`)
   - `cities` — **Specific US cities/metros** (e.g., `["Raleigh, NC", "Durham, NC", "Charlotte, NC", "Atlanta, GA"]`)
   - `us_national` — **Entire United States** (nationwide search; great for B2B SaaS & remote-delivery startups)
   - `local_tiers` — **Local drive-time rings** around your home city, state, and 5-digit ZIP (Tier 1: ~45m, Tier 2: ~90m, Tier 3: ~240m)
   *(Also ask their HQ/home city, 2-letter state, and time zone—e.g. `Raleigh, NC` / `America/New_York`—for briefing timestamps and regional baselines.)*
6. **Reachability Mode & Warm Context:**
   - **Outbound vs. Warm-Only (`allow_cold_outreach`):** Include outbound-reachable buyers and decision-makers (`true` — **recommended for startups**), or restrict strictly to warm intros and local in-person rooms (`false`)?
   - Any existing warm contacts, trade associations/conferences, customer wins to pattern-match, or sectors/buyer types to **avoid**? *(Capture these in `operator_thesis_md` and `local_orgs`.)*

---

## Step 3: Assemble & Apply the Workspace Pack

Translate the operator's answers into the structured pack JSON and pipe it into `bun run scope apply-pack` (or call the `scope_configure_pack` MCP tool).

### Schema & Valid Enum Reference

- **`profile.geography_mode`**: `"local_tiers" | "cities" | "states" | "us_national"`
- **`profile.target_states`**: array of 2-letter uppercase US state codes, e.g. `["NC", "SC", "VA"]`
- **`profile.target_cities`**: array of `"City, ST"` strings, e.g. `["Raleigh, NC", "Charlotte, NC"]`
- **`profile.home_time_zone`**: valid IANA time zone string, e.g. `"America/New_York"`, `"America/Chicago"`, `"America/Denver"`, `"America/Los_Angeles"`
- **`profile.cbsa_code`**: 5-digit string (e.g. `"39580"` for Raleigh-Cary, `"16740"` for Charlotte, `"12420"` for Austin) or `null`
- **`capabilities[].kind`**: `"delivery" | "commercial_relationship" | "domain"` (`proficiency`: integer `1`–`5`)
- **`offerings[].offering_type`**: `"product_licensing" | "custom_implementation" | "project_service" | "diagnostic_advisory" | "retainer_managed" | "training_workshop" | "fractional_or_employment" | "partnership"`
- **`industries[].category_type`**: `"naics_sector" | "custom_cross_naics"`

### Example: Applying the Pack via CLI

```bash
cat <<'EOF' | bun src/cli/scope.ts apply-pack
{
  "profile": {
    "name": "Jordan Lee (Acme Workflow AI)",
    "headline": "B2B Workflow Automation for Specialty Trade & Industrial Suppliers",
    "bio_summary": "Founder building AI-assisted quoting, dispatch, and procurement software for mid-market industrial distributors and specialty contractors.",
    "sales_background": "Founder-led consultative B2B sales combining targeted outbound, trade associations, and customer referrals.",
    "domain_and_delivery_background": "Full-stack product engineering and workflow integration with ERP, estimating, and field-service systems.",
    "geography_mode": "states",
    "target_states": ["NC", "SC", "VA"],
    "home_city": "Raleigh",
    "home_state": "NC",
    "home_country": "US",
    "origin_zip": "27601",
    "home_region_label": "Carolinas & Virginia",
    "home_time_zone": "America/New_York",
    "cbsa_code": "39580",
    "weekly_hours_available": 30,
    "min_engagement_usd": 12000,
    "target_engagement_usd": 36000,
    "target_buyer_employee_min": 25,
    "target_buyer_employee_max": 400,
    "target_buyer_revenue_min_usd": 5000000,
    "target_buyer_revenue_max_usd": 150000000,
    "prefer_owner_led_buyers": true,
    "allow_cold_outreach": true,
    "spendable_bd_budget_usd": 1500
  },
  "capabilities": [
    {
      "name": "Estimating & Quoting Workflow Automation",
      "category": "software_product",
      "kind": "delivery",
      "proficiency": 5,
      "evidence_summary": "Automated BOM extraction and quote turnaround for high-volume B2B bids.",
      "transferable_to": "Distributors, fabricators, MEP contractors, and equipment suppliers."
    },
    {
      "name": "Founder-Led Technical Discovery",
      "category": "commercial",
      "kind": "commercial_relationship",
      "proficiency": 4,
      "evidence_summary": "Direct discovery with owners, COOs, and VP Operations.",
      "transferable_to": "Independent and regional mid-market operators."
    }
  ],
  "offerings": [
    {
      "name": "Annual Platform Subscription + Onboarding",
      "offering_type": "product_licensing",
      "typical_price_min_usd": 18000,
      "typical_price_max_usd": 48000,
      "typical_duration_weeks": 4,
      "solo_deliverable": true,
      "description": "Core SaaS platform license with turnkey ERP/quoting workflow integration."
    },
    {
      "name": "30-Day Paid Workflow Pilot",
      "offering_type": "diagnostic_advisory",
      "typical_price_min_usd": 6000,
      "typical_price_max_usd": 12000,
      "typical_duration_weeks": 4,
      "solo_deliverable": true,
      "description": "Scoped pilot proving quote-speed and margin lift on live bids before annual rollout."
    }
  ],
  "local_orgs": [
    {
      "name": "Carolinas AGC (Associated General Contractors)",
      "city": "Charlotte",
      "state": "NC",
      "org_type": "trade_association",
      "target_segments_summary": "Commercial and specialty contractors across NC and SC."
    }
  ],
  "operator_thesis_md": "# Operator Thesis\n\n- **Primary target:** Companies serving booming industrial/grid/healthcare buildouts in NC, SC, and VA—especially distributors, fabricators, and specialty contractors drowning in manual quoting and scheduling.\n- **Decision-makers:** Owner/President, COO, VP Operations, Chief Estimator.\n- **Avoid:** Locked branch offices with zero regional purchasing authority; slow Fortune 500 12-month RFP cycles."
}
EOF
```

If the operator named custom niche industries to evaluate alongside the defaults, add each via:
```bash
bun src/cli/scope.ts add-industry --name "Industrial Electrical & HVAC Equipment Distributors" --naics "423610,423730" --description "Regional wholesale distributors supplying commercial MEP and grid contractors."
```

Verify the workspace initialized cleanly:
```bash
bun src/cli/scope.ts status
```

---

## Step 4: Start Locally & Wire Into the Coding Agent

1. **Start Opportunity Scope locally in the background:**
   - **Development mode** (API on `http://127.0.0.1:4310` + Vite UI on `http://127.0.0.1:5173`):
     ```bash
     bun dev
     ```
   - **Or single-port production mode** (serves built UI + API together on `http://127.0.0.1:4310`):
     ```bash
     bun run build && bun start
     ```
   - Verify health:
     ```bash
     curl -sf http://127.0.0.1:4310/api/runs/health
     ```

2. **Wire Opportunity Scope into the user's coding agent (MCP + Skill + CLI):**
   - **Claude Code / Cursor:**
     - Inside this repo, `.mcp.json` and `.claude/skills/opportunity-scope/SKILL.md` are automatically discovered.
     - To register globally so Opportunity Scope tools work from *any* directory in Claude Code:
       ```bash
       claude mcp add opportunity-scope -- bun --cwd "$(pwd)" src/mcp/server.ts
       ```
   - **OpenAI Codex CLI:**
     - `.agents/skills/opportunity-scope/SKILL.md` is automatically available inside this repo.
     - Register the MCP server in Codex CLI:
       ```bash
       codex mcp add opportunity-scope -- bun --cwd "$(pwd)" src/mcp/server.ts
       ```
   - **Antigravity:**
     - `.agents/skills/opportunity-scope/SKILL.md` is automatically available inside this repo.
     - Add an MCP stdio server named `opportunity-scope` with command `bun` and args `["--cwd", "<absolute_path_to_opportunity_scope>", "src/mcp/server.ts"]` to `.agents/mcp_config.json` in this repo (or `~/.gemini/config/mcp_config.json` to use it from any directory).
   - **Windsurf / Other MCP Clients:**
     - Add an MCP stdio server with command `bun` and args `["--cwd", "<absolute_path_to_opportunity_scope>", "src/mcp/server.ts"]`.
   - **Direct CLI (`bun run scope`):**
     - Works in every terminal and coding agent immediately:
       - `bun run scope status` — Workspace, profile, geography, and agent health
       - `bun run scope industries` — List industries and 3-step research coverage
       - `bun run scope add-industry --name "..." [--naics "238210"] [--description "..."]` — Seed a niche vertical
       - `bun run scope scan [industry-id-or-slug]` — **Step 1:** Census CBP + macro health scan
       - `bun run scope deep-dive <industry-id-or-slug>` — **Step 2:** Map value chain ("who serves whom") & buyer segments
       - `bun run scope hunt [industry-id-or-slug]` — **Step 3:** Find reachable accounts & decision-makers in target geography
       - `bun run scope scout` — Scout high-buyer-density trade associations & events
       - `bun run scope mission "<freeform research question>"` — Run a custom research mission
       - `bun run scope note "<raw meeting or lead note>"` — Log & enrich a firsthand note
       - `bun run scope pursuits` / `bun run scope dossier <company-id>` / `bun run scope briefing` — Read ranked pursuits, dossiers, and today's briefing

3. **Hand Off Clearly & Offer Step 1:**
   - Give the operator their live local URL (`http://127.0.0.1:5173` or `http://127.0.0.1:4310`).
   - Recap their configured geography, buyer size band, and the **3-step workflow** (1. Scan thriving industries → 2. Map value-chain ecosystems & who serves whom → 3. Hunt reachable companies & decision-makers).
   - Ask if they would like you to kick off **Step 1 (`bun run scope scan`)** right now!
