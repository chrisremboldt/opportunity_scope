---
name: opportunity-scope
description: Set up, configure, and operate Opportunity Scope to discover thriving industries, map value-chain ecosystems, and find reachable B2B buyers and decision-makers.
---

# Opportunity Scope Skill

Use this skill whenever the user wants to **set up Opportunity Scope**, **update their operator profile/geography/offerings**, or **generate and research B2B leads** using the 3-step Opportunity Scope workflow.

## 1. First-Time Setup & Operator Discovery Interview

If `bun src/cli/scope.ts status` (or MCP tool `scope_status`) shows `initialized: false`—or if the user asks to set up or reconfigure Opportunity Scope for their business—follow [`docs/AGENT_SETUP.md`](../../../docs/AGENT_SETUP.md) step by step:

1. **Never invent products, pricing, or geography silently.** Ask the 2-part **Operator Discovery Interview** first:
   - **Part 1 (Business & Buyer):** Name & company, what they build/sell, 1–4 concrete offerings + deal sizes (`min_engagement_usd`, `target_engagement_usd`), ideal buyer employee/revenue band (`target_buyer_employee_min`–`max`, `target_buyer_revenue_min_usd`–`max_usd`), owner-led preference (`prefer_owner_led_buyers`), and decision-maker titles.
   - **Part 2 (Industries, Geography & Reachability):** Starting industries (and whether they sell *into* those industries, to companies *serving* them, or to companies *serving those vendors*), `geography_mode` (`states`, `cities`, `us_national`, or `local_tiers`), `allow_cold_outreach` (`true` for outbound + warm, `false` for warm-only), plus warm contacts/associations/exclusions for `operator_thesis_md`.
2. Check `.env` (`SCOPE_AGENT_PROVIDER`, optional `SCOPE_WORKSPACE_DIR`, and free `CENSUS_API_KEY` from `https://api.census.gov/data/key_signup.html`).
3. Apply the pack via `scope_configure_pack` (MCP) or `bun src/cli/scope.ts apply-pack` (stdin JSON), start the local app (`bun dev` or `bun run build && bun start`), and verify `http://127.0.0.1:4310/api/runs/health`.

## 2. Operating the 3-Step Lead-Generation Funnel

Always guide research in sequence rather than jumping straight to blind account hunting:

1. **Step 1 — Discover Thriving Industries (`macroScan`):**
   - Pulls US Census County Business Patterns establishment/payroll density plus realized revenue growth, operating margins, and funded customer backlogs.
   - Add niche verticals first if needed: `scope_add_industry` or `bun run scope add-industry --name "..." --naics "..."`.
   - Run: `scope_trigger_run` (`playbook: "macroScan"`) or `bun run scope scan`.
2. **Step 2 — Map the Ecosystem / "Who Serves Whom" (`industryDeepDive`):**
   - Maps value-chain profit pools for top-scoring industries: companies in the sector, companies serving them, and companies serving *those* suppliers, isolating urgent funded bottlenecks and buyer segments.
   - Run: `scope_trigger_run` (`playbook: "industryDeepDive"`, `input: { industry_id }`) or `bun run scope deep-dive <industry-id-or-slug>`.
3. **Step 3 — Find Reachable Companies & Decision-Makers (`localMarketHunt`):**
   - Discovers specific companies and budget-holding decision-makers across the configured `geography_mode` (`states`, `cities`, `us_national`, or `local_tiers`), penalizing branch offices without purchasing authority.
   - Run: `scope_trigger_run` (`playbook: "localMarketHunt"`, optional `input: { industry_id }`) or `bun run scope hunt [industry-id-or-slug]`.

## 3. MCP Tools & CLI Quick Reference

| Goal | MCP Tool | CLI Command (`bun run scope ...`) |
|---|---|---|
| Check setup, geography & health | `scope_status` | `status` |
| Write operator pack (`pack/*`) | `scope_configure_pack` | `apply-pack` (JSON on stdin) |
| List industries & coverage | `scope_list_industries` | `industries` |
| Add custom target vertical | `scope_add_industry` | `add-industry --name "..." [--naics "..."]` |
| Trigger research playbook | `scope_trigger_run` | `scan`, `deep-dive <id>`, `hunt [id]`, `scout`, `mission "..."` |
| Monitor active/recent runs | `scope_get_runs` | `status` |
| Capture firsthand field note | — | `note "<raw meeting or lead note>"` |
| List ranked target accounts | `scope_list_pursuits` | `pursuits` |
| Inspect full company dossier | `scope_get_dossier` | `dossier <company-id>` |
| Read today's briefing | `scope_today_briefing` | `briefing` |

> **Safety Invariant:** Opportunity Scope performs autonomous research only—never send automated emails, DMs, or calendar invites on the operator's behalf unless explicitly instructed outside Opportunity Scope.
