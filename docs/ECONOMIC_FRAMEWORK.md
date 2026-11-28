# Economic Framework & Analytical Safeguards

This document defines the universal economic reasoning behind **Opportunity Scope**. It applies regardless of who the operator is, what profession or craft they practice, or which city/state they call home.

Coding agents MUST encode these distinctions into **Claude research prompts (`src/codex/playbooks/*`)**, **scoring logic (`src/shared/scoring.ts`)**, and **UI labels** so the engine thinks like a sharp commercial economist rather than a generic directory scraper.

---

## 1. The Core Inversion: Follow Funded Demand, Not Hype or Personal Bias

Independent practitioners and founders frequently ask the wrong question first:
- **Wrong order:** *"What am I excited to build or offer, and how do I convince a market to pay for it?"*
- **Right order:** **"Where is economic value expanding, who is capturing operating profit and positive cash flow, where is funded demand overwhelming internal capacity, and which accessible decision-makers can I realistically meet and serve?"**

An industry can have tremendous publicity, conferences, passionate participants, and genuinely hard problems—and still be a poor market if its participants lack cash flow and discretionary budgets. Conversely, an unglamorous regional business with months of contracted backlog, healthy margins, and growing pains is often an ideal buyer for a capable specialist—whether that specialist delivers software engineering, operations consulting, design, recruiting, financial advisory, marketing, training, or fractional leadership.

---

## 2. Six Universal Economic Distinctions

1. **Industry Growth $\neq$ Industry Financial Health:**
   - Output, revenue, or headcount can grow rapidly while operating margins shrink or participants burn investor equity.
   - Mature, moderate-growth sectors (`3%–7%` annual growth) with `20%–35%` operating margins and outdated internal workflows often make far healthier buyers than `50%` forecast-growth sectors with negative cash flow.
   - Evaluate **growth** and **financial health** on separate axes—never collapse them into one opaque number.
2. **Capital Inflows $\neq$ Operating Cash Flow:**
   - Distinguish customer revenue, operating profit, free cash flow, and signed/funded contracts from venture capital raises, debt, subsidies/grants, and non-binding press releases.
3. **Follow the Backlog of Funded Work:**
   - One of the highest-signal commercial indicators is **committed customer orders/backlog outpacing organizational capacity**.
   - Businesses overwhelmed by funded work experience urgent, budget-backed scaling pain: hiring/onboarding bottlenecks, scheduling/dispatch strain, quality/compliance slips, quoting delays, post-acquisition integration chaos, and margin leakage.
4. **Map the Value Chain & Profit Pools (Look Past the Headline Sector):**
   - Headline industries distribute profits unevenly across upstream and downstream roles. When large enterprises deploy capital, their own free cash flow may compress while **equipment suppliers, specialty subcontractors, regional distributors, service agencies, and maintenance providers** capture funded revenue and hit acute bottlenecks.
   - Often the best customer for a one-person or boutique practice is **not** a Fortune 500 giant with an 18-month vendor qualification gauntlet, but a **$5M–$150M independent or regional operator** in the value chain whose owner or COO can approve an engagement in two conversations.
5. **Local Presence $\neq$ Local Purchasing Authority:**
   - A national corporation operating a branch office, retail store, or plant in the operator's metro (`branch_no_authority`) may have zero local budget authority if purchasing is centralized at out-of-state headquarters.
   - Independent owner-operated companies, local/regional headquarters, and newly consolidated regional platforms have real local decision-makers.
6. **Evidence $\neq$ Inference (Unknown Stays `null`):**
   - Explicitly separate observed facts, company disclosures, long-range forecasts, estimates, AI-generated problem hypotheses, and customer-confirmed facts from real conversations.
   - Private-company financials are frequently unavailable; leave unknown values `null` (reducing score `coverage`) rather than guessing or penalizing them with fake zeroes.

---

## 3. Interchangeable Operator & Geographic Specificity

**Opportunity Scope is a parameterized engine.** Nothing in the codebase may hardcode a single city, state, MSA code, or profession:

- **Any Skill Set / Discipline:** An operator might be a software/AI engineer, an operations consultant, a fractional CFO/accountant, a brand/product designer, a healthcare practice advisor, an executive recruiter, an HR/training specialist, or a commercial broker. All playbook prompts dynamically read the active operator's `profile`, `capabilities`, `offerings`, and optional `operator_thesis.md` via `src/codex/promptContext.ts` to match industry bottlenecks against what *this specific operator* actually delivers.
- **Any Home Market:** Geographic tiers (`Tier 1 Immediate Metro`, `Tier 2 Greater Region`, `Tier 3 Driveable/Regional`, `Tier 4 National`), origin city/state/ZIP, submarket lists, and U.S. Census `cbsa_code` come entirely from the active workspace's `operator_profile`.

---

## 4. Analytical Safeguards Required in Every Claude Playbook

1. Never equate projected employment or output growth with operating profitability.
2. Never equate venture funding or government grants with recurring customer budgets.
3. Never present a plausible workflow bottleneck as a confirmed customer need—mark it `hypothesis` until a real conversation confirms it.
4. Never extrapolate public-company margins onto small private firms as verified fact.
5. Always generate **counterevidence / reasons NOT to enter** alongside upside signals.
6. When evaluating chambers, associations, and events in the operator's region, **score buyer density vs. vendor/peer noise** so the operator spends time in rooms with actual decision-makers rather than rooms full of other service vendors.
7. Never fabricate URLs, publication dates, event attendees, or personal introductions. Past events (`start_at < now`) must never surface as upcoming events.
