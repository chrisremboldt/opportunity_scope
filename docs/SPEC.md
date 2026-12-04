# Opportunity Scope — Complete Engineering Specification (v3: Parameterized Engine + Pluggable Workspace Architecture)

**Engine Repository:** `opportunity_scope`  
**Execution Model:** Single end-to-end build ("goal march") by an autonomous coding agent  
**Runtime Mode:** Local-only application (`localhost`), pluggable **Workspace Directory** (`SCOPE_WORKSPACE_DIR`), local SQLite runtime database + Git-syncable JSONL/Markdown state, AI workloads executed autonomously via a local Claude Code (`claude`), OpenAI Codex (`codex`), or Google Antigravity (`agy`) CLI.

---

## 1. Product Mission & Two-Repo Pluggable Architecture

Build **Opportunity Scope**, a local-first autonomous market-intelligence, profit-pool mapping, and relationship-discovery workbench.

### 1.1 Clean Separation Between Engine Repo and Personal Workspace Repo

The software MUST cleanly separate **the reusable tool** from **who is using it and what they have researched**:

1. **The Engine Repo (`opportunity_scope` — shareable with family, friends, or peers in any state/profession):**
   - Contains **zero** hardcoded personal biography, **zero** hardcoded city/state names in logic or column names, and **zero** assumptions that the operator is a software engineer.
   - Works equally well for a software/AI engineer in Reno, NV, a healthcare/operations advisor or creative strategist in another discipline, or a friend consulting in Austin, TX or Charlotte, NC.
2. **The Workspace Directory (`SCOPE_WORKSPACE_DIR` — private per operator, optionally its own private Git repo):**
   - Resolved from `process.env.SCOPE_WORKSPACE_DIR` (loaded from `.env`, defaulting to `./workspace` which is git-ignored inside the engine repo).
   - Can point directly at a sibling **private Git repository** (for example `../opportunity_scope_<yourname>`) so all operator-specific profile packs, accumulated research state, private contacts, meeting notes, and readable Markdown dossiers stay versioned and synced in the operator's personal repo while keeping the engine repo 100% clean and shareable.
   - If a new user (e.g., spouse or friend) clones `opportunity_scope` with no existing workspace, a **60-Second Onboarding Wizard** lets them enter their city/state/ZIP + paste a short background summary so Claude auto-generates their personalized `pack/` files (`onboardingBootstrap` playbook) and launches immediately.

### 1.2 Non-Negotiable Operating Rules

1. **Zero Approval Queues / Zero Clerical Gatekeeping:** There is NO `ImportCandidate` staging inbox and NO manual review gate for database writes. Validated agent outputs commit directly and idempotently to SQLite and auto-export to the workspace state files. Every record retains provenance (`created_by: 'agent' | 'operator' | 'public_data'`, `run_id`, timestamps, and linked sources) so the operator can inspect, edit, pin, or dismiss anything inline.
2. **Operator Edits Are Sacred (`operator_locked = 1`):** Whenever the operator manually edits a field, overrides a score, pins/dismisses a lead, or logs private relationship/meeting notes, set `operator_locked = 1`. Subsequent autonomous AI runs may append new dated claims, events, or signals, but **must never overwrite operator-locked fields or private notes**.
3. **Compounding Adaptive Memory (Wins & Dismissals):** Whenever the operator dismisses an industry/company (`dismissal_reason`), rejects an opportunity (`rejection_reason`), pins a pursuit, or confirms customer pain/signed work, `buildAdaptiveMemoryPromptBlock(db)` feeds those positive and negative patterns into future Claude runs so the radar adapts to real-world feedback.
4. **Autonomous Heavy Lifting, Human Handshakes:** AI autonomously gathers data, maps value chains, surfaces companies/people/events, drafts outreach angles, and prepares meeting briefs. AI **never** sends emails, messages contacts, or modifies external calendars.
5. **Separate Growth from Financial Health & Buyer Access:** Never conflate projected industry growth or VC funding with operating profitability, cash generation, or local purchasing authority.
6. **Unknown Remains `null`, Never Fake Precision:** Missing private-company revenue/margins remain `null` and are excluded from score denominators while reducing `coverage`. Never invent citations, URLs, revenue figures, mutual acquaintances, or event attendance.
7. **Non-Linear Workflow & Unified Pursuits:** The operator can drop a person, company, referral, or meeting directly into the app after a real-world conversation without first linking an industry or NAICS code; background enrichment fills in context afterward. Every company pursuit is experienced on **one single scrollable Dossier page**.

---

## 2. Locked Technical Stack

Do not substitute frameworks or introduce Docker, Postgres, Redis, ORMs with heavy codegen, or cloud services.

| Layer | Technology | Notes |
|---|---|---|
| **Runtime & Package Manager** | **Bun (`>= 1.3`) + TypeScript (`strict: true`)** | Single `package.json` at repo root. Automatically reads `.env`. |
| **Database & Workspace Sync** | **`bun:sqlite` + Drizzle ORM + Deterministic JSONL/MD Sync** | Live SQLite at `<WORKSPACE_DIR>/db/opportunity_scope.sqlite` (`WAL` + `FTS5`) paired with git-diffable `<WORKSPACE_DIR>/state/*.jsonl` and readable `<WORKSPACE_DIR>/briefs/*.md`. |
| **Backend API** | **Hono (`hono`) served via `Bun.serve`** | Port `4310` (configurable via `PORT`). REST JSON endpoints + Server-Sent Events (`/api/runs/stream`). |
| **AI Execution Engine** | **Local Claude Code CLI (`claude`), OpenAI Codex CLI (`codex`), or Google Antigravity CLI (`agy`)** | `SCOPE_AGENT_PROVIDER=auto\|claude\|codex\|antigravity` picks the runner (`auto` prefers whichever is installed and signed in: Claude, then Codex, then Antigravity). Binaries are overridable via `CLAUDE_BIN` / `CODEX_BIN` / `AGY_BIN`. Auth is `claude login` or `ANTHROPIC_API_KEY`, `codex login` or `CODEX_API_KEY`, and an interactive `agy` sign-in (probed with `agy models`). |
| **Validation** | **Zod (`zod`) + JSON Schema generator** | Shared schemas validate API payloads, workspace pack JSON, and `--json-schema` structured output for `claude -p`. |
| **Frontend** | **React 19 + Vite + Tailwind CSS v4 + TanStack Query + Lucide Icons** | Port `5173` in dev (proxying `/api` to `4310`); static bundle served by Hono in `bun start`. |
| **Testing** | **`bun:test` + Playwright (1 smoke spec only)** | Strictly bounded 5-file test suite defined in Section 10. Do NOT build an evaluation gym. |

---

## 3. Repository & Workspace Directory Layouts

### 3.1 Engine Repository (`opportunity_scope`)

```text
opportunity_scope/
├── AGENTS.md
├── CLAUDE.md
├── README.md
├── .env.example                         # Documents SCOPE_WORKSPACE_DIR=./workspace
├── .gitignore                           # Ignores .env, workspace/, node_modules/, dist/, *.sqlite*
├── package.json
├── tsconfig.json
├── vite.config.ts
├── drizzle.config.ts
├── docs/
│   ├── SPEC.md                          # This specification
│   ├── AGENT_SETUP.md                   # Coding-agent setup playbook and operator interview
│   ├── ECONOMIC_FRAMEWORK.md            # Operator-agnostic economic & analytical principles
│   └── BUILD_PROMPT.md                  # Goal-march build kickoff prompt
├── profiles/
│   ├── default-us-industries.json       # Default 25-industry U.S. starter universe
│   └── example-template/                # Clean reference pack for new users
│       ├── profile.json
│       ├── capabilities.json
│       └── offerings.json
├── src/
│   ├── shared/
│   │   ├── types.ts                     # Shared TS types & enums
│   │   ├── schemas.ts                   # Zod schemas for Pack files, API & Claude outputs
│   │   └── scoring.ts                   # Pure deterministic scoring & coverage functions
│   ├── workspace/
│   │   ├── resolver.ts                  # Resolves SCOPE_WORKSPACE_DIR & directory structure
│   │   ├── packLoader.ts                # Reads/writes pack/*.json + pack/operator_thesis.md
│   │   └── sync.ts                      # Exports/hydrates state/*.jsonl + briefs/*.md + optional git commit/push
│   ├── db/
│   │   ├── client.ts                    # bun:sqlite instance, pragmas, FTS5 setup, backup/restore
│   │   ├── schema.ts                    # Operator- & location-agnostic Drizzle table definitions
│   │   ├── migrate.ts                   # Idempotent schema initializer
│   │   ├── upsert.ts                    # Deduplicating upserts respecting operator_locked
│   │   └── bootstrap.ts                 # Hydrates DB from workspace state/*.jsonl or seeds from pack/*.json
│   ├── cli/
│   │   └── scope.ts                     # `bun run scope`: status, apply-pack, industries, runs, pursuits, dossier, briefing
│   ├── mcp/
│   │   └── server.ts                    # Dependency-free stdio MCP server over the same operations (`.mcp.json`)
│   ├── codex/
│   │   ├── adapter.ts                   # Claude/Codex/Antigravity CLI resolver, provider choice, auth probes, subprocess runner
│   │   ├── runner.ts                    # Background job manager, concurrency=2, SSE emitter + post-run sync
│   │   ├── promptContext.ts             # Builds dynamic <operator_context> & <geography_context> from DB/Pack
│   │   ├── memory.ts                    # Builds positive/negative operator feedback prompt block
│   │   └── playbooks/                   # Parameterized autonomous playbooks
│   │       ├── onboardingBootstrap.ts   # Generates pack/*.json from a new user's bio + city/ZIP
│   │       ├── macroScan.ts             # Scan/refresh industry growth, health, backlog, risks
│   │       ├── industryDeepDive.ts      # Value chain, profit pools, buyer segments + red-team
│   │       ├── localMarketHunt.ts       # Find real Tier 1-3 local/regional companies, buyers & signals
│   │       ├── eventScout.ts            # Discover local associations & upcoming buyer events
│   │       ├── customMission.ts         # Freeform natural-language research -> SQLite entities
│   │       ├── noteCaptureEnrich.ts     # Parse messy firsthand note + background company enrich
│   │       └── copilot.ts               # Interactive Q&A / thesis challenge (`claude -p --resume`)
│   ├── ingest/
│   │   └── censusCbp.ts                 # Public Census CBP fetcher (US vs. the profile's metro, chosen states, or US only)
│   ├── server/
│   │   ├── index.ts                     # Bun.serve entry point
│   │   └── routes/                      # Hono route modules
│   │       ├── briefing.ts              # Zoom 1: Today Briefing & ranked next handshakes
│   │       ├── industries.ts            # Zoom 2: Macro radar, value chains, buyer segments
│   │       ├── pursuits.ts              # Zoom 3: Pursuits list + Unified Pursuit Dossier API
│   │       ├── eventsNetwork.ts         # Associations, events, people, warm intro paths
│   │       ├── ledger.ts                # Meetings, proposals, collected cash & BD budget
│   │       ├── omnibar.ts               # Universal Dispatch Mission + Messy Note Capture endpoint
│   │       ├── workspace.ts             # Profile, capabilities, offerings, weights, onboarding & git sync
│   │       └── runs.ts                  # Trigger playbooks, SSE stream, copilot chat
│   └── web/
│       ├── index.html
│       ├── main.tsx
│       ├── App.tsx                      # Top Shell (or Onboarding Wizard if workspace uninitialized)
│       ├── components/
│       │   ├── OnboardingWizard.tsx     # 60-second setup for new users cloning the repo
│       │   ├── CommandOmnibar.tsx       # Persistent bar + Cmd+K: Note Drop-in OR Research Mission
│       │   ├── ScoreBadge.tsx           # Renders score + coverage % + tooltip breakdown
│       │   ├── GrowthHealthPlot.tsx     # Pure SVG 2D scatter/bubble quadrant chart
│       │   ├── PursuitDossier.tsx       # Unified scrollable company/people/path/events/deal dossier
│       │   ├── EvidenceDrawer.tsx       # Slide-over showing sources, claims, counterevidence
│       │   ├── CashLedgerDrawer.tsx     # Slide-over for pipeline stages, cash collected & BD budget
│       │   ├── ProfileSettingsDrawer.tsx# Slide-over for Profile, Pack sync, Weights & Git Sync
│       │   └── CopilotDrawer.tsx        # Persistent Claude Q&A / "Challenge This" drawer
│       └── views/
│           ├── BriefingView.tsx         # Nav 1 (Default): Next Handshakes, Events, Signals, Follow-ups
│           ├── MacroRadarView.tsx       # Nav 2: 2D Plot + Industry Table + Value-Chain Profit Pools
│           ├── PursuitsView.tsx         # Nav 3: Filterable Pursuits + Unified PursuitDossier pane
│           └── EventsNetworkView.tsx    # Nav 4: Local Events Calendar, Orgs & Private Network
└── tests/
    ├── fixtures/
    │   ├── fake-claude.sh
    │   ├── fake-codex.sh
    │   └── fake-agy.sh
    ├── scoring.test.ts
    ├── upsert-provenance.test.ts
    ├── claude-adapter.test.ts
    ├── api-workflow.test.ts
    └── e2e/
        └── smoke.pw.ts
```

### 3.2 Pluggable Workspace Directory Layout (`<SCOPE_WORKSPACE_DIR>`)

Whether `<SCOPE_WORKSPACE_DIR>` points to `./workspace` or a private sibling Git repo like `../opportunity_scope_<yourname>`, it follows this structure:

```text
<SCOPE_WORKSPACE_DIR>/
├── pack/                                # Git-tracked operator specificity & starter seeds
│   ├── profile.json                     # Operator identity, home city/state/ZIP/CBSA, Tier 1-3 cities, budget & weights
│   ├── capabilities.json                # Delivery, commercial/relationship, and domain strengths (any profession!)
│   ├── offerings.json                   # Services, diagnostics, retainers, products, or fractional roles offered
│   ├── industries.json                  # Optional custom industry list (falls back to default-us-industries.json)
│   ├── local_orgs.json                  # Starter local chambers, associations & trade groups
│   └── operator_thesis.md               # Optional personal context, calibration lessons & guardrails injected into prompts
├── state/                               # Git-tracked deterministic sorted JSONL mirror of canonical SQLite tables
│   └── *.jsonl                          # Auto-exported after writes; auto-hydrates SQLite on a new machine!
├── briefs/                              # Git-tracked human-readable Markdown summaries (great on GitHub Mobile)
│   ├── TODAY.md                         # Auto-rendered top handshakes, upcoming events & follow-ups
│   └── pursuits/                        # Auto-rendered `<company-slug>.md` unified dossiers for pinned/active pursuits
├── excerpts/                            # Git-tracked saved source text snippets (`<sha256>.txt`)
├── db/                                  # Git-ignored fast local SQLite runtime (`opportunity_scope.sqlite` + WAL)
├── runs/                                # Git-ignored raw Claude stream-JSON logs & schemas
└── backups/                             # Git-ignored timestamped `.sqlite` backup files
```

---

## 4. Database Schema Specification (`src/db/schema.ts`)

All table and column names MUST be **location-agnostic and discipline-agnostic** (never name columns after a city, such as `<city>_*`, or restrict enums to software-only offerings). Use string ULIDs/UUIDs (`id TEXT PRIMARY KEY`), ISO-8601 UTC timestamps (`TEXT`), integer booleans (`0`/`1`), and explicit `REAL`/`INTEGER` columns.

### 4.1 Operator, Capabilities, Offerings & Geography Settings

1. **`operator_profile`** (single row `id = 'default'`, synced two-way with `pack/profile.json`):
   - `is_initialized` (`0|1`, default `0` until loaded from `pack/profile.json` or completed via `OnboardingWizard`)
   - `name`, `headline`, `bio_summary`, `sales_background`, `domain_and_delivery_background`, `operator_thesis_md` (`TEXT`, nullable)
   - **Parameterized Geography:**
     - `geography_mode` (`'local_tiers' | 'cities' | 'states' | 'us_national'`, default `'local_tiers'`), `target_states_json` (two-letter codes, used by `states`), `target_cities_json` (`"City, ST"` strings, used by `cities`). Home city, state and ZIP are required only in `local_tiers`.
     - `home_city` (`TEXT`), `home_state` (`TEXT`), `home_country` (`TEXT`, default `'US'`), `origin_zip` (`TEXT`), `home_region_label` (`TEXT` — e.g., `'Northern Nevada'`, `'Central Texas'`)
     - `cbsa_code` (`TEXT`, nullable — U.S. Census MSA CBSA code used by `censusCbp.ts`)
     - `tier1_label` (`TEXT`, default `'Immediate Metro'`), `tier1_radius_minutes` (`INTEGER`, default `45`), `tier1_cities_json` (`TEXT` — JSON string array)
     - `tier2_label` (`TEXT`, default `'Greater Region'`), `tier2_radius_minutes` (`INTEGER`, default `90`), `tier2_cities_json` (`TEXT`)
     - `tier3_label` (`TEXT`, default `'Driveable Region'`), `tier3_radius_minutes` (`INTEGER`, default `240`), `tier3_cities_json` (`TEXT`)
   - **Commercial & Capacity Parameters:**
     - `weekly_hours_available` (`REAL`), `max_concurrent_projects` (`INTEGER`, default `2`)
     - `target_first_revenue_days` (`INTEGER`, default `60`)
     - Optional buyer screening preferences in `pack/profile.json` include `target_buyer_revenue_min_usd`, `target_buyer_revenue_max_usd`, `target_buyer_employee_min` / `target_buyer_employee_max` (used when cited revenue is unavailable), `prefer_owner_led_buyers`, and `allow_cold_outreach` (`0|1`, default `0`: when `1`, hunts may return buyers reachable only by outbound contact).
     - `min_engagement_usd` (`INTEGER`), `target_engagement_usd` (`INTEGER`)
     - `spendable_bd_budget_usd` (`REAL` — **explicit operator-controlled value, never auto-inflated by unpaid invoices**)
     - `auto_git_sync` (`0|1`, default `0` — if `1` and `<WORKSPACE_DIR>` has `.git`, auto-commits exported `pack/state/briefs` after runs)
     - `scoring_weights_json` (`TEXT` — configurable JSON weights + `min_coverage_threshold` default `0.4`)
     - `updated_at`
2. **`operator_capabilities`** (synced with `pack/capabilities.json`):
   - `id`, `name`, `category` (`TEXT` — open string supporting any profession: e.g., `'engineering'`, `'ai_systems'`, `'operations'`, `'design'`, `'marketing'`, `'finance'`, `'healthcare'`, `'sales_networking'`), `kind` (`'delivery' | 'commercial_relationship' | 'domain'`), `proficiency` (`1..5`), `evidence_summary`, `transferable_to`, `operator_locked` (`1`)
3. **`commercial_offerings`** (synced with `pack/offerings.json`):
   - `id`, `name`, `offering_type` (`'diagnostic_advisory' | 'project_service' | 'custom_implementation' | 'retainer_managed' | 'training_workshop' | 'product_licensing' | 'fractional_or_employment' | 'partnership'`), `typical_price_min_usd`, `typical_price_max_usd`, `typical_duration_weeks`, `solo_deliverable` (`0|1`), `description`

### 4.2 Provenance, Sources, Claims & Agent Runs

4. **`agent_runs`**:
   - `id`, `playbook` (`'onboardingBootstrap' | 'macroScan' | 'industryDeepDive' | 'localMarketHunt' | 'eventScout' | 'customMission' | 'noteCaptureEnrich' | 'copilot'`), `status` (`'queued' | 'running' | 'completed' | 'failed' | 'cancelled'`), `target_ref` (`TEXT`, nullable), `user_input` (`TEXT`, nullable), `prompt_summary` (`TEXT`), `codex_thread_id` (`TEXT`, nullable), `tokens_used` (`INTEGER`, nullable), `records_written` (`INTEGER`, default `0`), `result_summary` (`TEXT`, nullable), `error_message` (`TEXT`, nullable), `started_at`, `completed_at`
5. **`sources`**:
   - `id`, `url` (`TEXT`, nullable), `title`, `publisher`, `source_category` (`'gov_stat' | 'sec_filing' | 'earnings_call' | 'trade_association' | 'company_site' | 'local_news' | 'event_page' | 'operator_interview' | 'operator_note'`), `published_at` (`TEXT`, nullable), `retrieved_at` (`TEXT`), `excerpt_path` (`TEXT`, nullable), `freshness_days` (`INTEGER`, default `90`)
6. **`claims`**:
   - `id`, `statement` (`TEXT`), `metric_name` (`TEXT`, nullable), `metric_value` (`REAL`, nullable), `metric_unit` (`TEXT`, nullable), `period_label` (`TEXT`, nullable), `geography` (`TEXT`, default `'US'`), `claim_type` (`'observed_fact' | 'calculated' | 'company_disclosure' | 'estimate' | 'forecast' | 'interpretation' | 'hypothesis' | 'customer_confirmed' | 'commercial_outcome'`), `polarity` (`'supporting' | 'contradicting' | 'neutral'`), `confidence` (`'low' | 'medium' | 'high'`), `status` (`'current' | 'superseded' | 'disputed'`), `source_id` (`FK -> sources.id`), `run_id` (`FK -> agent_runs.id`, nullable), `created_by` (`'agent' | 'operator' | 'public_data'`), `created_at`
7. **`evidence_links`** (many-to-many polymorphic join):
   - `id`, `claim_id` (`FK -> claims.id`), `subject_type` (`'industry' | 'value_chain_node' | 'buyer_segment' | 'company' | 'person' | 'opportunity' | 'event'`), `subject_id` (`TEXT`), `polarity` (`'supporting' | 'contradicting'`)
   - Unique index on `(claim_id, subject_type, subject_id)`.

### 4.3 Industries, Value Chains & Buyer Segments

8. **`industries`**:
   - `id`, `slug` (`UNIQUE`), `name`, `naics_codes_json` (`TEXT`), `category_type` (`'naics_sector' | 'custom_cross_naics'`), `description`
   - Cached latest realized vs. forecast indicators (all nullable `REAL` with paired claim links):
     - `us_establishments`, `local_establishments` (establishments in `profile.cbsa_code` MSA), `local_location_quotient`
     - `revenue_growth_realized_pct`, `employment_growth_forecast_pct`, `operating_margin_pct`, `cash_conversion_signal` (`'strong' | 'mixed' | 'weak' | 'unknown'`), `backlog_months`
   - `demand_durability` (`'structural' | 'contract_backed' | 'cyclical' | 'subsidy_dependent' | 'speculative' | 'unknown'`)
   - `summary_thesis` (`TEXT`), `counter_thesis` (`TEXT` — mandatory reasons NOT to enter), `research_depth` (`'seeded' | 'scanned' | 'deep_dived'`)
   - `operator_status` (`'active' | 'watch' | 'dismissed'`), `dismissal_reason` (`TEXT`, nullable), `operator_locked` (`0|1`), `updated_at`
9. **`value_chain_nodes`**:
   - `id`, `industry_id` (`FK -> industries.id`), `role_name`, `position_order` (`INTEGER`), `who_pays_them` (`TEXT`), `who_they_pay` (`TEXT`), `margin_profile` (`'high' | 'medium' | 'thin' | 'unknown'`), `pricing_power` (`'strong' | 'moderate' | 'weak' | 'unknown'`), `bottleneck_summary` (`TEXT`), `capex_beneficiary_score` (`1..5`, nullable)
10. **`buyer_segments`**:
    - `id`, `industry_id` (`FK -> industries.id`, nullable), `value_chain_node_id` (`FK -> value_chain_nodes.id`, nullable), `name`, `typical_revenue_range`, `typical_employee_range`, `typical_buyer_titles_json`, `procurement_friction` (`'low_owner_led' | 'moderate_ops_led' | 'high_enterprise_rfp' | 'unknown'`), `growth_stress_summary`, `incumbent_tools_or_vendors_summary`, `recommended_initial_offer`, `operator_locked` (`0|1`), `updated_at`

### 4.4 Companies (Pursuits), People, Network, Events & Ledger

11. **`companies`**:
    - `id`, `normalized_domain` (`TEXT`, nullable, indexed), `name`, `website`, `city`, `state`, `address_precision` (`'exact' | 'city' | 'metro' | 'national'`), `geographic_tier` (`1 | 2 | 3 | 4`), `estimated_drive_minutes` (`INTEGER`, nullable)
    - `industry_id` (`FK`, nullable), `buyer_segment_id` (`FK`, nullable)
    - `ownership_type` (`'owner_operated' | 'private_independent' | 'pe_backed_platform' | 'public' | 'franchise' | 'unknown'`)
    - `facility_role` (`'hq' | 'regional_office_with_authority' | 'branch_no_authority' | 'operating_site_unknown_authority'`), `local_purchasing_authority` (`'confirmed' | 'likely' | 'unlikely' | 'unknown'`)
    - `employee_band` (`TEXT`, nullable), `revenue_band` (`TEXT`, nullable — stays `null` if unknown private firm), `financial_health_signal` (`'strong' | 'stable' | 'strained' | 'unknown'`)
    - `growth_signals_json` (`TEXT`), `systems_or_ops_notes` (`TEXT`, nullable), `why_now_summary` (`TEXT`), `disconfirming_notes` (`TEXT`)
    - `operator_notes` (`TEXT`, nullable — sacred operator field), `operator_status` (`'target' | 'pinned' | 'active_pursuit' | 'dismissed'`), `dismissal_reason` (`TEXT`, nullable — **fed into adaptive negative memory**), `operator_locked` (`0|1`), `updated_at`
12. **`people`**:
    - `id`, `company_id` (`FK -> companies.id`, nullable), `full_name`, `role_title`, `role_category` (`'owner_founder' | 'exec_ops' | 'exec_finance' | 'exec_tech' | 'exec_commercial' | 'department_lead' | 'connector_peer' | 'other'`), `is_local_market` (`0|1|null`), `purchasing_authority` (`'confirmed' | 'likely' | 'influencer_only' | 'unknown'`), `public_profile_url` (`TEXT`, nullable), `verified_at` (`TEXT`, nullable), `is_private_contact` (`0|1`, default `0`), `private_notes` (`TEXT`, nullable), `operator_locked` (`0|1`), `updated_at`
13. **`relationships`**:
    - `id`, `from_person_id` (`TEXT` — `'operator'` or `people.id`), `to_person_id` (`FK -> people.id`), `org_id` (`FK -> networking_orgs.id`, nullable), `relationship_strength` (`'direct_warm' | 'acquaintance' | 'shared_group' | 'second_degree'`), `path_status` (`'possible' | 'intro_planned' | 'intro_requested' | 'intro_made' | 'met_directly'`), `context_notes` (`TEXT`), `is_private` (`0|1`, default `1`), `created_by` (`'operator' | 'agent'`), `updated_at`
14. **`networking_orgs`**:
    - `id`, `name`, `website`, `city`, `state`, `org_type` (`'chamber' | 'trade_association' | 'exec_peer_group' | 'professional_council' | 'industry_chapter'`), `buyer_density_score` (`1..5`, nullable), `vendor_noise_level` (`'low' | 'medium' | 'high' | 'unknown'`), `membership_cost_usd` (`REAL`, nullable), `target_segments_summary` (`TEXT`), `why_join_or_attend` (`TEXT`), `updated_at`
15. **`events`**:
    - `id`, `org_id` (`FK -> networking_orgs.id`, nullable), `industry_id` (`FK -> industries.id`, nullable), `title`, `start_at` (`TEXT`), `end_at` (`TEXT`, nullable), `venue_name`, `city`, `state`, `is_virtual` (`0|1`), `cost_usd` (`REAL`, nullable), `source_url` (`TEXT`), `verified_at` (`TEXT`), `geographic_tier` (`1 | 2 | 3 | 4`), `expected_buyer_roles`, `confirmed_speakers_sponsors_json` (`TEXT`), `related_company_ids_json` (`TEXT`, default `'[]'`), `handshake_potential_score` (`1..5`, nullable), `prep_brief_md` (`TEXT`, nullable), `attendance_status` (`'suggested' | 'planned' | 'attended' | 'skipped'`), `debrief_notes` (`TEXT`, nullable), `updated_at`
16. **`opportunities`**:
    - `id`, `company_id` (`FK -> companies.id`, nullable), `buyer_segment_id` (`FK -> buyer_segments.id`, nullable), `primary_person_id` (`FK -> people.id`, nullable), `offering_id` (`FK -> commercial_offerings.id`, nullable)
    - `title`, `problem_statement`, `workflow_affected`, `validation_level` (`'hypothesis' | 'pattern_observed' | 'customer_confirmed' | 'budget_confirmed' | 'paid_contract'`)
    - `estimated_annual_cost_of_pain_usd` (`REAL`, nullable), `cost_assumptions_text` (`TEXT`, nullable)
    - `proposed_solution_summary`, `credible_angle_for_operator` (`TEXT` — dynamically maps active operator's capabilities/offerings to problem), `best_access_route` (`TEXT`), `next_action` (`TEXT`), `next_action_due_at` (`TEXT`, nullable)
    - `stage` (`'target_identified' | 'access_path_selected' | 'conversation_held' | 'discovery_qualified' | 'proposal_sent' | 'signed' | 'delivered' | 'paused' | 'rejected'`)
    - `rejection_reason` (`TEXT`, nullable), `expected_deal_usd` (`REAL`, nullable), `expected_delivery_cost_usd` (`REAL`, default `0`), `expected_travel_bd_cost_usd` (`REAL`, default `0`), `operator_locked` (`0|1`), `updated_at`
17. **`meetings`**:
    - `id`, `company_id` (`FK`, nullable), `person_id` (`FK`, nullable), `opportunity_id` (`FK`, nullable), `event_id` (`FK`, nullable), `occurred_at` (`TEXT`), `meeting_type` (`'coffee_in_person' | 'event_chat' | 'office_visit' | 'phone_video'`), `raw_notes` (`TEXT`), `confirmed_pains_json` (`TEXT`), `budget_authority_learned` (`TEXT`), `follow_up_action` (`TEXT`), `follow_up_due_at` (`TEXT`, nullable), `created_at`
18. **`financial_events`**:
    - `id`, `opportunity_id` (`FK`, nullable), `company_id` (`FK`, nullable), `event_type` (`'proposal_sent' | 'contract_signed' | 'invoice_sent' | 'cash_collected' | 'delivery_expense' | 'bd_travel_expense'`), `amount_usd` (`REAL`), `occurred_at` (`TEXT`), `notes` (`TEXT`)
19. **`assessments`**:
    - `id`, `subject_type` (`'industry' | 'buyer_segment' | 'company_handshake' | 'opportunity_first_revenue'`), `subject_id` (`TEXT`), `assessment_kind` (`TEXT`), `dimensions_json` (`TEXT`), `score_0_to_100` (`REAL`, nullable), `coverage_0_to_1` (`REAL`), `missing_dimensions_json` (`TEXT`), `primary_reasons_json` (`TEXT`), `counter_evidence_json` (`TEXT`), `what_to_verify_next` (`TEXT`), `is_manual_override` (`0|1`), `override_reason` (`TEXT`, nullable), `evaluated_at` (`TEXT`)
20. **`copilot_messages`**:
    - `id`, `thread_key` (`TEXT`), `codex_thread_id` (`TEXT`, nullable), `role` (`'user' | 'assistant'`), `content_md` (`TEXT`), `referenced_subjects_json` (`TEXT`), `created_at`
21. **`search_fts`** (`VIRTUAL TABLE USING fts5(subject_type, subject_id, title, body)`):
    - Maintained on upsert across industries, companies, people, opportunities, claims, events, and meetings.

---

## 5. Deterministic Scoring & Coverage Mathematics (`src/shared/scoring.ts`)

### 5.1 Core Formula

For a dimension set $D$ where each dimension $i \in D$ has configured weight $w_i > 0$ ($\sum_{i \in D} w_i = 1.0$) and rating $r_i \in \{1, 2, 3, 4, 5, \text{null}\}$:

- Let $K = \{ i \in D \mid r_i \neq \text{null} \}$ be the subset of known dimensions. A research rating is known when a current, subject-linked claim supports that dimension. Structured firsthand meetings can establish company access and buyer urgency.
- **Coverage:** $\text{coverage} = \sum_{i \in K} w_i \in [0, 1]$
- **Normalized Score:**
  $$\text{score} = \begin{cases} \text{null} & \text{if } K = \emptyset \\ \text{round}\!\left(100 \times \frac{\sum_{i \in K} w_i \cdot (r_i / 5)}{\sum_{i \in K} w_i},\ 1\right) & \text{otherwise} \end{cases}$$

### 5.2 Invariants

1. **Never substitute `3` or `0` for `null`.** Unknown dimensions stay `null`, list in `missing_dimensions`, and reduce `coverage`.
2. **Minimum Coverage Filter & Ranking Dampener:** Ranked briefing lists default to `coverage >= min_coverage_threshold` (`0.40`), with a UI toggle for `"Low-Coverage / Needs Signal"`. Sort action priority using `effective_rank_score = score * (0.5 + 0.5 * coverage)` while always showing `score` and `coverage %` side-by-side. Coverage-weighted industry and buyer-segment assessments adjust the priority of automatic company scores, with more weight on the segment.
3. **Four Standard Assessment Models (Configurable Weights):**
   - **Industry Macro Health & Opportunity:** `financial_health` (30%), `funded_demand_backlog` (25%), `value_chain_profit_pool` (20%), `realized_growth` (15%), `low_structural_risk` (10%).
   - **Buyer Segment Attractiveness:** `buyer_financial_health` (30%), `urgent_funded_problems` (25%), `decision_maker_access` (20%), `economic_growth` (15%), `operator_skill_advantage` (10%).
   - **Handshake Score (Company Pursuit Level):** `decision_maker_access` (30%), `local_geo_meeting_practicality` (20%), `relationship_or_event_path` (20%), `buyer_capacity_and_urgency` (20%), `operator_credibility_fit` (10%).
     - When `geography_mode` is not `local_tiers` and the operator has not configured `company_handshake` weights, the defaults become `decision_maker_access` (35%), `buyer_capacity_and_urgency` (30%), `relationship_or_event_path` (15%), `operator_credibility_fit` (15%), `local_geo_meeting_practicality` (5%), so distance does not dominate a statewide or national search.
     - *Hard rules:* If `facility_role == 'branch_no_authority'`, cap `decision_maker_access <= 2`. If a company has no operator contact, no warm relationship edge, and no verified local association/event orbit, cap `relationship_or_event_path <= 2`. An executive named only in public research does not lift the cap.
   - **First Revenue Cash Contribution:** `net_contribution_if_paid = collected_or_expected_cash - direct_delivery_cost - acquisition_travel_cost`. Proposed/invoiced amounts never count as `cash_collected`, and `spendable_bd_budget_usd` only changes when edited directly by the operator.

---

## 6. Workspace Persistence, Git Sync & Parameterized Claude Engine

### 6.1 Workspace Boot & State Sync (`src/workspace/`)

1. **Boot Sequence (`src/db/bootstrap.ts`):**
   - Resolve `workspaceDir = resolve(process.env.SCOPE_WORKSPACE_DIR ?? './workspace')` and ensure subdirectories (`pack/`, `state/`, `briefs/pursuits/`, `excerpts/`, `db/`, `runs/`, `backups/`) exist.
   - Initialize `<workspaceDir>/db/opportunity_scope.sqlite` and run migrations.
   - **Case A — Existing Workspace State (`state/*.jsonl` non-empty and SQLite is freshly created):** Hydrate all canonical tables + `FTS5` from `state/*.jsonl` and `pack/*.json` so cloning a personal workspace repo onto a new machine immediately restores 100% of research, contacts, notes, and deals!
   - **Case B — Initialized Pack (`pack/profile.json` exists, `state/` empty):** Seed `operator_profile`, `operator_capabilities`, `commercial_offerings`, `industries` (from `pack/industries.json` or fallback `profiles/default-us-industries.json`), and `networking_orgs` (from `pack/local_orgs.json`), then export initial `state/*.jsonl` and `briefs/TODAY.md`.
   - **Case C — Uninitialized Fresh Clone (`pack/profile.json` missing):** Seed `profiles/default-us-industries.json` only, leave `operator_profile.is_initialized = 0`, and render `OnboardingWizard.tsx` on first page load.
2. **Continuous Deterministic Export & Git Sync (`src/workspace/sync.ts`):**
   - After every completed Claude run or operator write mutation, deterministically export canonical SQLite tables sorted by `id` to `<workspaceDir>/state/<table>.jsonl`, sync profile/capability/offering edits back to `<workspaceDir>/pack/*.json`, and regenerate `<workspaceDir>/briefs/TODAY.md` + `<workspaceDir>/briefs/pursuits/<slug>.md` for pinned/active pursuits.
   - `POST /api/workspace/git-sync` checks if `<workspaceDir>/.git` exists: returns `{ isGitRepo, dirtyFiles, branch, remoteUrl }` on `GET /api/workspace/status`, and runs `git add pack state briefs excerpts && git commit -m "sync: <summary>"` (plus `git push` if a remote is configured and `push: true`) when invoked or when `auto_git_sync = 1`.

### 6.2 Dynamic Prompt Context Assembly (`src/codex/promptContext.ts`)

**Zero operator or geographic details may be hardcoded in playbook strings.** Discovery and enrichment call `buildPromptContext(db)` to inject the blocks below. Macro scans receive geography and the selected industry names so the economic read stays independent of prior hypotheses.
1. **`<operator_context>`:** Dynamically rendered from `operator_profile`, `operator_capabilities`, and `commercial_offerings`. The separate `<operator_hypotheses>` block contains the operator’s optional thesis for testing.
2. **`<geography_context>`:** Dynamically rendered from `geography_mode`, `target_states_json`, `target_cities_json`, `home_city`, `home_state`, `home_region_label`, `origin_zip`, `cbsa_code`, and `tier1` / `tier2` / `tier3` submarket lists and drive-time thresholds.
3. **`<adaptive_memory>` (`src/codex/memory.ts`):** Dynamically rendered from `pinned`/`active_pursuit` companies, `customer_confirmed`/`signed` opportunities, and `dismissed`/`rejected` items with reasons.

### 6.3 Claude Code CLI Execution (`src/codex/adapter.ts`)

1. Resolve binary order: `process.env.CLAUDE_BIN` → `~/.local/bin/claude` → `which claude`. Auth comes from `claude login` (probed with `claude auth status`) or `ANTHROPIC_API_KEY`; `CLAUDE_MODEL` optionally pins the model.
2. Execute structured runs from the workspace directory via:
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
   *(Pipe prompt via `stdin`, close `stdin`. The final `result` event carries `structured_output`; it is also written to `<workspaceDir>/runs/<run_id>.output.json`.)*
3. With `SCOPE_AGENT_PROVIDER=codex` (or `auto` resolving to Codex), the same request runs as `codex exec -c web_search="live" --json --output-schema <schemaPath> -o <outputPath> --sandbox read-only --skip-git-repo-check --ephemeral -` with the prompt on `stdin`. The schema is tightened for Codex (every object closes `additionalProperties` and requires all of its properties), `thread.started` supplies the session id, and copilot threads continue with `codex exec resume <thread_id>`, starting fresh if the thread cannot be resumed.
4. With `SCOPE_AGENT_PROVIDER=antigravity` (or `auto` resolving to Antigravity), the same request runs as `agy --output-format stream-json --json-schema <schemaPath> --disable-slash-commands --sandbox --settings '<run-only permissions>' [--model $AGY_MODEL] -p '<prompt>'`. The run-only settings (never saved) allow `read_url(*)` and `read_file(*)` and deny `command(*)` and `write_file(*)`, because a headless run otherwise approves shell commands itself. The prompt is an argument, prefixed with a note that shell and writes are disabled (a prompt near the OS argument limit is written to `runs/<run_id>.prompt.md` and referenced instead). Stream lines are keyed by `event`: `init` supplies `conversation_id`, `step_update` tool steps (ending `DONE`, or `ERROR` with `tool_info.error`) become progress, and the final `result` carries `status`, `structured_output`, `error` and `usage`. Copilot threads continue with `--conversation <id>`, starting fresh if it cannot be resumed. `--dangerously-skip-permissions` is never passed. A blocked tool does not stop the run, so a run whose web tool requests were all blocked is failed, never saved; a usage-limit failure (`RESOURCE_EXHAUSTED`) is reported with a pointer to `agy usage` and `AGY_MODEL`. Verified against `agy` 1.5.24, where the model receives web search but no page-reading tool in print mode.
5. Stream JSONL progress over SSE (`/api/runs/stream`), validate output with Zod, upsert directly into SQLite inside `db.transaction(...)`, recompute scores, and run `exportWorkspaceState(db, workspaceDir)`.

### 6.4 Required Autonomous Playbooks (`src/codex/playbooks/`)

1. **`onboardingBootstrap` ("Build My Workspace"):**
   - Input: `{ name, home_city, home_state, origin_zip, raw_background_and_goals, min_engagement_usd, target_engagement_usd, spendable_bd_budget_usd }`.
   - Uses Claude web search to resolve the user's U.S. Census MSA `cbsa_code`, map realistic Tier 1 (`<=45m`), Tier 2 (`<=90m`), and Tier 3 (`<=4h`) surrounding cities, extract structured `capabilities` and `offerings` tailored to *their* exact profession (engineering, consulting, design, healthcare, finance, trades, etc.), identify 6–8 real high-buyer-density chambers/associations in their metro, write `pack/*.json`, initialize SQLite, and mark `is_initialized = 1`.
2. **`macroScan` ("Scan / Refresh Macro Industries"):**
   - Runs `censusCbp.ts` comparing U.S. national establishments/payroll against the profile's scope (`profile.cbsa_code` MSA in `local_tiers`, the summed `target_states` in `states`, the states of the target cities in `cities` when no CBSA is set, national counts only in `us_national`) + live search for BLS projections, sector operating margins, funded backlogs, and structural risks.
3. **`industryDeepDive` ("Map Value Chain & Profit Pools"):**
   - Maps upstream/downstream `value_chain_nodes`, profit pools, bottlenecks, mandatory **Adversarial Counter-Thesis**, and 2–4 `buyer_segments` matched against `<operator_context>`.
4. **`localMarketHunt` ("Hunt Local Buyers & Signals"):**
   - Hunts up to ten real companies in the scope set by `geography_mode` (Tiers 1–3 in `local_tiers`; the target cities and their metros, the target states, or the whole US otherwise, using `geographic_tier` 4 beyond drive range). An industry-scoped hunt that returns a company outside that scope is rejected. It classifies `facility_role` (HQ vs. branch without authority), captures expansion/hiring/M&A signals, identifies verifiable local decision-makers (`people`), and creates tailored `opportunities` + `Handshake` assessments.
5. **`eventScout` ("Scout Local Associations & Upcoming Events"):**
   - Discovers upcoming (`start_at >= today`) chambers, trade chapters, and industry events in `<geography_context>`, scores `buyer_density_score` vs. `vendor_noise_level`, and generates **Event Prep Briefs**.
6. **`customMission` ("Freeform Research Dispatch -> SQLite"):**
   - Accepts any natural-language research mission from `CommandOmnibar` and writes discovered industries, segments, companies, people, events, opportunities, and cited claims directly to SQLite.
7. **`noteCaptureEnrich` ("Messy Real-World Drop-In + Background Enrich"):**
   - Parses raw field notes into `operator_locked = 1` records, then enriches public company/industry/assessment context in the background without overwriting operator assertions.
8. **`copilot` ("Ask Scope / Challenge Pursuit"):**
   - Multi-turn conversational analysis and red-teaming via `<claude_bin> -p --resume <session_id> --output-format stream-json` with the same read-only research tools.

---

## 7. Backend API Surface (`src/server/routes/`)

- `GET /api/workspace/status` | `POST /api/workspace/onboard` | `GET /api/profile` | `PUT /api/profile` | `POST /api/workspace/git-sync` | `POST /api/backups/export` | `POST /api/backups/restore`
- `POST /api/omnibar/dispatch` (`{ text, mode?: 'auto' | 'mission' | 'note' }`)
- `GET /api/briefing/today`
- `GET /api/industries` | `POST /api/industries` | `GET /api/industries/:id` | `PATCH /api/industries/:id` | `POST /api/industries/ingest-census`
- `GET /api/pursuits` | `POST /api/pursuits` | `GET /api/pursuits/:companyId/dossier` | `PATCH /api/pursuits/:companyId`
- `GET /api/events-network` | `POST /api/people` | `PATCH /api/people/:id` | `POST /api/relationships` | `POST /api/events` | `PATCH /api/events/:id`
- `GET /api/ledger` | `POST /api/opportunities` | `PATCH /api/opportunities/:id` | `POST /api/meetings` | `POST /api/financial-events`
- `GET /api/evidence/:subjectType/:subjectId` | `GET /api/search?q=...`
- `GET /api/runs/health` | `GET /api/runs` | `GET /api/runs/stream` (SSE) | `POST /api/runs/trigger` | `POST /api/runs/:id/cancel` | `POST /api/copilot/ask`

---

## 8. Frontend UX: Onboarding + 3 Zoom Levels + Unified Dossier (`src/web/`)

- **Dynamic Market Labels:** Every UI label dynamically reflects `profile.home_city` and `profile.home_region_label` (e.g., `"Hunt Northern Nevada Buyers"`, `"Hunt Central Texas Buyers"`—never a hardcoded city name in React components!).
- **Industry research coverage:** The Macro & Profit Pools register shows each industry's scan, deep dive, saved value-chain roles, and linked local opportunities. A completed search with no local opportunities is distinct from an industry that has not been searched. Industry actions use the stable industry ID and follow the saved prerequisites: scan, then deep dive and map the value chain in one run, then hunt for local opportunities using that map. A regional hunt can still search across industries independently.
- **First-Run Onboarding (`OnboardingWizard.tsx`):** Shown only when `profile.is_initialized === 0`. Lets a spouse, friend, or new user enter their name, city/state/ZIP, target deal range, and a freeform paragraph about their skills/background (or click `"Load Example Template"`), launching `onboardingBootstrap` to generate their workspace pack automatically.
- **Persistent Top Command Header:**
  1. **4 Zoom-Level Views:** `1. Briefing (Today)` · `2. Macro & Profit Pools` · `3. Pursuits` (with single-page `PursuitDossier.tsx`) · `4. Events & Network`
  2. **Universal `CommandOmnibar` (`Cmd+K`):** Toggleable / auto-detected `[Dispatch Research]` vs. `[Log Note / Lead]` + `FTS5` search + 1-click preset triggers (`Scan Macro Industries`, `Scout Local Events`).
  3. **Utility Pills:** `Live Agent Activity` · `Workspace Sync` (shows workspace name + 1-click Git commit/push when backed by a private repo) · `$ Collected · $ BD Budget` (`CashLedgerDrawer`) · `Ask Copilot` (`CopilotDrawer`) · `Profile & Weights` (`ProfileSettingsDrawer`).

---

## 9. Goal-March Execution Sequence & Bounded Verification Plan

### Anti-Bloat Testing Directive (READ CAREFULLY)
**DO NOT build an AI evaluation gym, mock LLM benchmark harness, snapshot test farm, or sprawling component unit tests.** Build **only** the **5 deterministic verification files** below.

1. **Milestone 1 — Workspace Engine, SQLite Schema, JSONL Sync & Deterministic Scoring:**
   - Implement `src/workspace/*`, `src/db/*`, `src/codex/promptContext.ts`, `src/codex/memory.ts`, and `src/shared/scoring.ts`.
   - **Test 1 (`tests/scoring.test.ts`):** Verifies known-weight score & coverage math, `null` preservation, `branch_no_authority` and directory-only caps, weight-change recalculation, and strict `cash_collected` vs. proposal/invoice + `spendable_bd_budget_usd` invariants.
   - **Test 2 (`tests/upsert-provenance.test.ts`):** Verifies company deduplication, `operator_locked = 1` protection, `buildAdaptiveMemoryPromptBlock(db)`, **parameterized pack loading (testing two completely different operator packs—e.g. a Reno engineer pack and an Austin healthcare/ops consultant pack—verifying `buildPromptContext` adapts with zero hardcoded strings)**, and `state/*.jsonl` export + fresh-SQLite hydration round-trip.
2. **Milestone 2 — Claude Code CLI Adapter, Parameterized Playbooks & Census Ingest:**
   - Implement `src/codex/adapter.ts`, `src/codex/runner.ts`, all 8 playbooks in `src/codex/playbooks/`, and `src/ingest/censusCbp.ts` (using `profile.cbsa_code`).
   - **Test 3 (`tests/claude-adapter.test.ts`):** Uses `tests/fixtures/fake-claude.sh` to verify `-p --output-format stream-json --json-schema ... --permission-mode dontAsk` flags, dynamic `<operator_context>` + `<geography_context>` + `<adaptive_memory>` injection, SSE streaming, direct SQLite writes + `state/*.jsonl` & `briefs/TODAY.md` export for `onboardingBootstrap`, `localMarketHunt`, `customMission`, and `noteCaptureEnrich`, plus non-destructive local `claude --version` check. The same file uses `tests/fixtures/fake-codex.sh` to verify the Codex flags, strict schema, provider selection and resume fallback; `tests/fixtures/fake-agy.sh` (mirroring real `agy` output) to verify the Antigravity flags and run-only permissions, sign-in probe, resume fallback, long-prompt handoff, usage-limit reporting and the refusal of runs without web access; state, city and nationwide hunt scoping and Census scopes; and the `bun run scope` CLI and MCP server against temporary workspaces.
3. **Milestone 3 — Hono REST + SSE Server & Workspace Git Sync:**
   - Implement `src/server/*`.
   - **Test 4 (`tests/api-workflow.test.ts`):** Verifies workspace pack boot, Omnibar note vs. mission routing, private warm contact `'possible'` status preservation, single-round-trip `GET /api/pursuits/:companyId/dossier`, upcoming vs. past event filtering, cash ledger math, and `POST /api/workspace/git-sync` committing `pack/state/briefs` cleanly inside a temporary git-initialized workspace directory.
4. **Milestone 4 — React + Tailwind Workbench, Onboarding Wizard & Unified Dossier:**
   - Implement `src/web/*` and verify production build (`bun run build`) served by Hono.
5. **Milestone 5 — Playwright Smoke Test & Live Sanity Run:**
   - **Test 5 (`tests/e2e/smoke.pw.ts`):** Verifies both uninitialized `OnboardingWizard` render and initialized workspace flow (`Briefing`, `Macro & Profit Pools` 25 industries + SVG 2D plot, `CommandOmnibar` lead capture, `PursuitDossier` unified view, `EvidenceDrawer`, `ProfileSettingsDrawer`, `CashLedgerDrawer`, dynamic home-region labels, zero console/page errors).
   - Run one live `localMarketHunt` or `customMission` batch against the active `SCOPE_WORKSPACE_DIR` when `claude auth status` reports a login to verify real citations, dossier rendering, and workspace `state/*.jsonl` + `briefs/*.md` generation.

---

## 10. Definition of Done

1. Zero personal biography or hardcoded city/state strings exist anywhere in `src/` (verified by searching `src/` for the active operator's name, city, and state and finding 0 matches).
2. `bun run typecheck` exits `0`.
3. `bun test` runs the 4 backend/workspace test suites in `< 5 seconds` and exits `0`.
4. `bun run test:e2e` runs `tests/e2e/smoke.pw.ts` and exits `0`.
5. `bun dev` boots cleanly against `SCOPE_WORKSPACE_DIR` (whether pointed at `../opportunity_scope_<yourname>` or a fresh `./workspace` for a spouse or friend in another state).
