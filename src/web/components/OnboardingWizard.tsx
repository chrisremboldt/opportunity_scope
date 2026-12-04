import { FormEvent, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, post, rows, str, obj } from '../client';
import Mark from './Mark';

type GeographyMode = 'local_tiers' | 'cities' | 'states' | 'us_national';

function parseCitiesInput(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (/[;\n]/.test(trimmed)) {
    return trimmed.split(/[;\n]+/).map(s => s.trim()).filter(Boolean);
  }
  const matches = trimmed.match(/[^,]+,\s*[A-Za-z]{2}(?=\s*,|$)|[^,]+/g);
  return (matches ?? [trimmed]).map(s => s.trim()).filter(Boolean);
}

function formatAgentProvider(health: Record<string, unknown>): string {
  const explicit = str(health.provider_label ?? health.label).trim();
  if (explicit) return explicit;
  const raw = str(health.provider ?? health.activeProvider ?? health.agent ?? health.binary).toLowerCase();
  if (raw.includes('codex')) return 'Codex CLI';
  if (raw.includes('antigravity') || raw.includes('agy')) return 'Antigravity CLI';
  if (raw.includes('claude')) return 'Claude Code';
  return 'Claude Code';
}

export default function OnboardingWizard({ onDone }: { onDone: () => void }) {
  const [form, setForm] = useState({
    name: '',
    geography_mode: 'local_tiers' as GeographyMode,
    target_states: '',
    target_cities: '',
    home_city: '',
    home_state: '',
    origin_zip: '',
    raw_background_and_goals: '',
    min_engagement_usd: '',
    target_engagement_usd: '',
    spendable_bd_budget_usd: '',
    target_buyer_employee_min: '',
    target_buyer_employee_max: '',
    allow_cold_outreach: true,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [runId, setRunId] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);

  const healthQuery = useQuery({
    queryKey: ['runs-health'],
    queryFn: () => api('/runs/health'),
    staleTime: 60_000,
  });
  const agentLabel = formatAgentProvider(obj(healthQuery.data));

  const runs = useQuery({
    queryKey: ['onboarding-run', runId],
    queryFn: () => api('/runs'),
    enabled: !!runId,
    refetchInterval: query => {
      const run = rows(query.state.data).find(item => item.id === runId);
      return run && ['completed', 'failed', 'cancelled'].includes(str(run.status)) ? false : 1500;
    },
  });
  const run = rows(runs.data).find(item => item.id === runId);
  const status = str(run?.status);
  const working = busy || (!!runId && !runs.isError && !['completed', 'failed', 'cancelled'].includes(status));

  useEffect(() => {
    if (status === 'completed') onDone();
  }, [status, onDone]);

  useEffect(() => {
    if (!runId || ['completed', 'failed', 'cancelled'].includes(status)) return;
    const startedMs = run?.started_at ? Date.parse(str(run.started_at)) : Date.now();
    const origin = Number.isFinite(startedMs) ? startedMs : Date.now();
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - origin) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [runId, status, run?.started_at]);

  const elapsedLabel = `${Math.floor(elapsedSec / 60)}:${String(elapsedSec % 60).padStart(2, '0')}`;
  const isLocalTiers = form.geography_mode === 'local_tiers';

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm({ ...form, [key]: value });

  const loadExample = async () => {
    setBusy(true);
    setError('');
    try {
      await post('/workspace/load-example', {});
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load example');
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setElapsedSec(0);
    try {
      const targetStates = form.target_states
        .split(/[\s,;]+/)
        .map(s => s.trim().toUpperCase())
        .filter(Boolean);
      const targetCities = parseCitiesInput(form.target_cities);
      const result = obj(
        await post('/workspace/onboard', {
          name: form.name,
          geography_mode: form.geography_mode,
          ...(form.geography_mode === 'states' ? { target_states: targetStates } : {}),
          ...(form.geography_mode === 'cities' ? { target_cities: targetCities } : {}),
          home_city: form.home_city.trim() || null,
          home_state: form.home_state.trim().toUpperCase() || null,
          origin_zip: form.origin_zip.trim() || null,
          raw_background_and_goals: form.raw_background_and_goals,
          min_engagement_usd: form.min_engagement_usd === '' ? null : Number(form.min_engagement_usd),
          target_engagement_usd: form.target_engagement_usd === '' ? null : Number(form.target_engagement_usd),
          target_buyer_employee_min: form.target_buyer_employee_min.trim() === '' ? null : Math.round(Number(form.target_buyer_employee_min)),
          target_buyer_employee_max: form.target_buyer_employee_max.trim() === '' ? null : Math.round(Number(form.target_buyer_employee_max)),
          allow_cold_outreach: form.allow_cold_outreach,
          spendable_bd_budget_usd: Number(form.spendable_bd_budget_usd) || 0,
        }),
      );
      const id = str(result.id);
      if (!id) throw new Error('Setup did not return a run ID');
      setRunId(id);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start setup');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="onboarding">
      <header className="gate-brand">
        <Mark size={18} />
        <span>OPPORTUNITY SCOPE</span>
      </header>
      <div className="gate-body">
        <section className="gate-story">
          <p className="eyebrow">3-STEP LEAD GENERATION ENGINE</p>
          <h1>Find the work worth pursuing.</h1>
          <p className="gate-lede">
            An attributable local research workspace that separates real customer cash flow from growth hype and turns thriving ecosystems into reachable B2B conversations.
          </p>
          <ul className="gate-previews">
            <li>
              <strong>1. Discover thriving industry segments</strong>
              <span>Pull Census County Business Patterns establishment and payroll density alongside realized growth, margins, and funded customer backlogs.</span>
            </li>
            <li>
              <strong>
                2. Map who serves them—and who serves <em>those</em> companies
              </strong>
              <span>Trace value-chain profit pools upstream and downstream to find buyer segments with urgent, funded bottlenecks.</span>
            </li>
            <li>
              <strong>3. Find reachable accounts &amp; decision-makers</strong>
              <span>Screen buying authority, company size, and warm or outbound paths across local tiers, chosen cities, states, or the entire US.</span>
            </li>
          </ul>
          <div
            className="panel"
            style={{ marginTop: 22, padding: '12px 14px', borderLeft: '3px solid var(--plan)', background: 'var(--sheet)' }}
          >
            <p className="meta-label" style={{ color: 'var(--plan)', marginBottom: 4 }}>
              SETTING UP WITH CLAUDE CODE, CODEX, ANTIGRAVITY, OR CURSOR?
            </p>
            <p style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.5 }}>
              Tell your coding agent: <code className="mono" style={{ color: 'var(--ink)' }}>&quot;Set up Opportunity Scope for my business&quot;</code> — it will interview you, tailor your industries and geography, wire up MCP/CLI tools, and launch your workspace.
            </p>
          </div>
        </section>

        <main className="gate-panel">
          <p className="eyebrow magenta">WORKSPACE INITIALIZATION</p>
          <h2>Make it yours.</h2>
          <p className="intro">Enter your offering, target geography, and buyer profile so Scope can configure your workspace pack, industries, and scores.</p>
          <form onSubmit={submit} className="form-grid">
            <label className="full">
              Your name
              <input required value={form.name} onChange={e => set('name', e.target.value)} placeholder="Founder or operator name (e.g. Jordan Lee — Acme AI)" />
            </label>
            <label className="full">
              Geographic scope
              <select value={form.geography_mode} onChange={e => set('geography_mode', e.target.value as GeographyMode)}>
                <option value="local_tiers">Local drive-time tiers (around ZIP)</option>
                <option value="cities">Specific US cities</option>
                <option value="states">State-by-state</option>
                <option value="us_national">Entire US (nationwide)</option>
              </select>
            </label>
            {form.geography_mode === 'states' && (
              <label className="full">
                Target states (comma-separated 2-letter codes)
                <input
                  required
                  value={form.target_states}
                  onChange={e => set('target_states', e.target.value)}
                  placeholder="e.g. NC, SC, VA"
                />
              </label>
            )}
            {form.geography_mode === 'cities' && (
              <label className="full">
                Target cities (comma-separated)
                <input
                  required
                  value={form.target_cities}
                  onChange={e => set('target_cities', e.target.value)}
                  placeholder="e.g. Raleigh, NC; Charlotte, NC; Atlanta, GA"
                />
              </label>
            )}
            <label>
              Home city
              <input
                required={isLocalTiers}
                value={form.home_city}
                onChange={e => set('home_city', e.target.value)}
                placeholder={isLocalTiers ? 'e.g. Raleigh' : 'Optional HQ city'}
              />
            </label>
            <label>
              State
              <input
                required={isLocalTiers}
                maxLength={2}
                value={form.home_state}
                onChange={e => set('home_state', e.target.value)}
                placeholder="2-letter code, e.g. NC"
              />
            </label>
            <label>
              ZIP code
              <input
                required={isLocalTiers}
                value={form.origin_zip}
                onChange={e => set('origin_zip', e.target.value)}
                placeholder={isLocalTiers ? '5-digit ZIP, e.g. 27601' : 'Optional ZIP'}
              />
            </label>
            <label>
              Minimum engagement
              <input
                type="number"
                min="0"
                value={form.min_engagement_usd}
                onChange={e => set('min_engagement_usd', e.target.value)}
                placeholder="Floor deal USD, e.g. 5000"
              />
            </label>
            <label>
              Target engagement
              <input
                type="number"
                min="0"
                value={form.target_engagement_usd}
                onChange={e => set('target_engagement_usd', e.target.value)}
                placeholder="Ideal ACV/project USD"
              />
            </label>
            <label>
              Business development budget
              <input
                type="number"
                min="0"
                value={form.spendable_bd_budget_usd}
                onChange={e => set('spendable_bd_budget_usd', e.target.value)}
                placeholder="Events/travel USD, e.g. 1000"
              />
            </label>
            <div className="full" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
              <label>
                Min employees
                <input
                  type="number"
                  min="0"
                  value={form.target_buyer_employee_min}
                  onChange={e => set('target_buyer_employee_min', e.target.value)}
                  placeholder="Optional buyer min, e.g. 15"
                />
              </label>
              <label>
                Max employees
                <input
                  type="number"
                  min="0"
                  value={form.target_buyer_employee_max}
                  onChange={e => set('target_buyer_employee_max', e.target.value)}
                  placeholder="Optional buyer max, e.g. 500"
                />
              </label>
            </div>
            <p className="full muted" style={{ fontSize: 11.5, marginTop: -4 }}>
              Deal sizes, BD budget, and buyer headcount calibrate account scoring (leave optional bounds blank if flexible).
            </p>
            <label className="full coverage-toggle" style={{ display: 'flex', margin: '0 0 2px' }}>
              <input
                type="checkbox"
                checked={form.allow_cold_outreach}
                onChange={e => set('allow_cold_outreach', e.target.checked)}
              />
              <span>Include outbound-reachable buyers (don&apos;t limit hunts to warm-only intros)</span>
            </label>
            <label className="full">
              What do you do, and what kind of work are you looking for?
              <textarea
                required
                rows={4}
                value={form.raw_background_and_goals}
                onChange={e => set('raw_background_and_goals', e.target.value)}
                placeholder="Describe what you build or sell, your ideal buyer roles, target industries (or companies serving them), and commercial goals."
              />
            </label>
            {runId && !runs.isError && (
              <div className="full settings-card" role="status" style={{ marginBottom: 0 }}>
                {status === 'failed' ? (
                  <p className="error">
                    {`Setup failed: ${str(run?.error_message, `Check ${agentLabel} authentication and try again.`)}`}
                  </p>
                ) : status === 'cancelled' ? (
                  <p>Setup was cancelled. Try again when ready.</p>
                ) : status === 'completed' ? (
                  <p>Workspace created. Opening your briefing…</p>
                ) : (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <strong>
                        {status === 'running' ? 'Building your workspace…' : 'Setup queued. Research will begin shortly.'}
                      </strong>
                      <span className="mono badge badge--planned">{elapsedLabel}</span>
                    </div>
                    {!!run?.prompt_summary && <p style={{ marginTop: 4 }}>{str(run.prompt_summary)}</p>}
                    <p className="muted" style={{ marginTop: 4, fontSize: 11.5 }}>
                      Live web research typically takes 2–4 minutes while your agent verifies regional data, buyer segments, and starter organizations.
                    </p>
                  </>
                )}
              </div>
            )}
            {runs.isError && (
              <p className="error full" role="alert">
                Could not check setup progress. Check the local server and try again.
              </p>
            )}
            {error && (
              <p className="error full" role="alert">
                {error}
              </p>
            )}
            <div className="full actions">
              <button className="primary" disabled={working}>
                {working ? `Building… (${elapsedLabel})` : 'Build my workspace'} <span>→</span>
              </button>
              <button type="button" className="text-button" disabled={working} onClick={() => void loadExample()}>
                Load example template
              </button>
            </div>
          </form>
        </main>
      </div>
      <footer className="gate-foot">
        <span className="simulation-pill">
          <span className="pulse" aria-hidden="true" />
          Local SQLite + {agentLabel} workspace
        </span>
        <span className="mono">Private local execution · zero autonomous outreach</span>
      </footer>
    </div>
  );
}
