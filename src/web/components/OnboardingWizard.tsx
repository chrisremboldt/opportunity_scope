import { FormEvent, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, post, rows, str, obj } from '../client';
import Mark from './Mark';

export default function OnboardingWizard({ onDone }: { onDone: () => void }) {
  const [form, setForm] = useState({
    name: '',
    home_city: '',
    home_state: '',
    origin_zip: '',
    raw_background_and_goals: '',
    min_engagement_usd: '',
    target_engagement_usd: '',
    spendable_bd_budget_usd: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [runId, setRunId] = useState('');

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
  const set = (key: keyof typeof form, value: string) => setForm({ ...form, [key]: value });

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
    try {
      const result = obj(
        await post('/workspace/onboard', {
          ...form,
          min_engagement_usd: form.min_engagement_usd === '' ? null : Number(form.min_engagement_usd),
          target_engagement_usd: form.target_engagement_usd === '' ? null : Number(form.target_engagement_usd),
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
          <p className="eyebrow">MARKET & RELATIONSHIP INTELLIGENCE</p>
          <h1>Find the work worth pursuing.</h1>
          <p className="gate-lede">
            An attributable local research workspace that separates real customer cash flow from growth hype and turns market signals into reachable conversations.
          </p>
          <ul className="gate-previews">
            <li>
              <strong>Follow funded demand</strong>
              <span>Separate realized operating margins and customer backlog from long-range forecasts and investor capital.</span>
            </li>
            <li>
              <strong>Surface disconfirming evidence</strong>
              <span>Preserve unknown private financials as unknown and flag branch offices without local buying authority.</span>
            </li>
            <li>
              <strong>Turn signals into handshakes</strong>
              <span>Map surrounding submarkets, buyer-dense associations, warm paths, and next questions around your own skills.</span>
            </li>
          </ul>
        </section>

        <main className="gate-panel">
          <p className="eyebrow magenta">WORKSPACE INITIALIZATION</p>
          <h2>Make it yours.</h2>
          <p className="intro">Enter your market and background so Scope can configure your local tiers, capabilities, and starter associations.</p>
          <form onSubmit={submit} className="form-grid">
            <label className="full">
              Your name
              <input required value={form.name} onChange={e => set('name', e.target.value)} placeholder="Name" />
            </label>
            <label>
              Home city
              <input required value={form.home_city} onChange={e => set('home_city', e.target.value)} placeholder="City" />
            </label>
            <label>
              State
              <input required value={form.home_state} onChange={e => set('home_state', e.target.value)} placeholder="State" />
            </label>
            <label>
              ZIP code
              <input required value={form.origin_zip} onChange={e => set('origin_zip', e.target.value)} placeholder="ZIP" />
            </label>
            <label>
              Minimum engagement
              <input type="number" min="0" value={form.min_engagement_usd} onChange={e => set('min_engagement_usd', e.target.value)} placeholder="USD" />
            </label>
            <label>
              Target engagement
              <input type="number" min="0" value={form.target_engagement_usd} onChange={e => set('target_engagement_usd', e.target.value)} placeholder="USD" />
            </label>
            <label>
              Business development budget
              <input type="number" min="0" value={form.spendable_bd_budget_usd} onChange={e => set('spendable_bd_budget_usd', e.target.value)} placeholder="USD" />
            </label>
            <label className="full">
              What do you do, and what kind of work are you looking for?
              <textarea
                required
                rows={4}
                value={form.raw_background_and_goals}
                onChange={e => set('raw_background_and_goals', e.target.value)}
                placeholder="Describe your background, strengths, and commercial goals in a few sentences."
              />
            </label>
            {runId && !runs.isError && (
              <p className="full" role="status">
                {status === 'failed'
                  ? `Setup failed: ${str(run?.error_message, 'Check Claude Code authentication and try again.')}`
                  : status === 'cancelled'
                    ? 'Setup was cancelled. Try again when ready.'
                    : status === 'completed'
                      ? 'Workspace created. Opening your briefing…'
                      : status === 'running'
                        ? 'Building your workspace. This may take a minute.'
                        : 'Setup queued. Research will begin shortly.'}
              </p>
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
                {working ? 'Building…' : 'Build my workspace'} <span>→</span>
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
          Local SQLite + Claude Code workspace
        </span>
        <span className="mono">Private local execution · zero autonomous outreach</span>
      </footer>
    </div>
  );
}
