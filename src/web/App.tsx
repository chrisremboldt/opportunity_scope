import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, obj, post, rows, str, money } from './client';
import OnboardingWizard from './components/OnboardingWizard';
import CommandOmnibar from './components/CommandOmnibar';
import EvidenceDrawer from './components/EvidenceDrawer';
import CashLedgerDrawer from './components/CashLedgerDrawer';
import ProfileSettingsDrawer from './components/ProfileSettingsDrawer';
import CopilotDrawer, { type CopilotContextTarget } from './components/CopilotDrawer';
import Mark from './components/Mark';
import BriefingView from './views/BriefingView';
import MacroRadarView from './views/MacroRadarView';
import PursuitsView from './views/PursuitsView';
import EventsNetworkView from './views/EventsNetworkView';

const views = ['Briefing', 'Macro & Profit Pools', 'Pursuits', 'Events & Network'] as const;

function parseStringList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(v => String(v).trim()).filter(Boolean);
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(v => String(v).trim()).filter(Boolean);
    } catch {
      return raw.split(/[,;]+/).map(v => v.trim()).filter(Boolean);
    }
  }
  return [];
}

function formatTerritoryRegion(profile: Record<string, unknown>): string {
  const mode = str(profile.geography_mode, 'local_tiers');
  const customLabel = str(profile.home_region_label).trim();
  if (mode === 'us_national') {
    return customLabel || 'United States';
  }
  if (mode === 'states') {
    const states = parseStringList(profile.target_states ?? profile.target_states_json);
    if (states.length > 0) {
      return states.length <= 5 ? states.join(', ') : `${states.slice(0, 4).join(', ')} +${states.length - 4}`;
    }
    return customLabel || str(profile.home_state, 'Selected states');
  }
  if (mode === 'cities') {
    const cities = parseStringList(profile.target_cities ?? profile.target_cities_json);
    if (cities.length > 0) {
      return cities.length <= 2 ? cities.join(' · ') : `${cities.slice(0, 2).join(' · ')} +${cities.length - 2} cities`;
    }
    return customLabel || str(profile.home_city, 'Selected cities');
  }
  return str(profile.home_region_label ?? profile.home_city, 'Your region');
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

export default function App() {
  const client = useQueryClient();
  const [view, setView] = useState<string>('Briefing');
  const [lowCoverage, setLowCoverage] = useState(false);
  const [selected, setSelected] = useState('');
  const [drawer, setDrawer] = useState('');
  const [evidence, setEvidence] = useState({ type: '', id: '' });
  const [copilotFocus, setCopilotFocus] = useState<CopilotContextTarget | null>(null);
  const [notice, setNotice] = useState('');

  const profileQuery = useQuery({
    queryKey: ['profile'],
    queryFn: () => api('/profile'),
    refetchInterval: query => (obj(query.state.data).is_initialized ? false : 3000),
  });
  const healthQuery = useQuery({
    queryKey: ['runs-health'],
    queryFn: () => api('/runs/health'),
    staleTime: 60_000,
  });
  const profile = obj(profileQuery.data);
  const initialized = Boolean(profile.is_initialized);
  const agentLabel = formatAgentProvider(obj(healthQuery.data));

  const briefing = useQuery({
    queryKey: ['briefing', lowCoverage],
    queryFn: () => api(`/briefing/today?lowCoverage=${lowCoverage ? 1 : 0}`),
    enabled: initialized,
  });
  const industries = useQuery({ queryKey: ['industries'], queryFn: () => api('/industries'), enabled: initialized });
  const pursuits = useQuery({ queryKey: ['pursuits'], queryFn: () => api('/pursuits'), enabled: initialized });
  const network = useQuery({ queryKey: ['network'], queryFn: () => api('/events-network'), enabled: initialized });
  const ledger = useQuery({ queryKey: ['ledger'], queryFn: () => api('/ledger'), enabled: initialized });
  const runsQuery = useQuery({
    queryKey: ['runs'],
    queryFn: () => api('/runs'),
    enabled: initialized,
    refetchInterval: query => {
      const current = Array.isArray(query.state.data) ? rows(query.state.data) : rows(obj(query.state.data).runs);
      return current.some(r => ['queued', 'running'].includes(str(r.status))) ? 2000 : 8000;
    },
  });
  const seenRunStatuses = useRef<Map<string, string> | null>(null);

  useEffect(() => {
    if (!initialized || !runsQuery.data) return;
    const current = Array.isArray(runsQuery.data) ? rows(runsQuery.data) : rows(obj(runsQuery.data).runs);
    if (seenRunStatuses.current === null) {
      seenRunStatuses.current = new Map(current.map(r => [str(r.id), str(r.status)]));
      return;
    }
    let finishedRun: Record<string, unknown> | null = null;
    for (const r of current) {
      const id = str(r.id);
      const status = str(r.status);
      const prev = seenRunStatuses.current.get(id);
      if (prev !== status && ['completed', 'failed', 'cancelled'].includes(status)) {
        finishedRun = r;
      }
      seenRunStatuses.current.set(id, status);
    }
    if (finishedRun) {
      const status = str(finishedRun.status);
      const playbook = str(finishedRun.playbook, 'research');
      const written = Number(finishedRun.records_written ?? 0);
      setNotice(
        status === 'completed'
          ? `Completed ${playbook}${written > 0 ? ` — ${written} records updated` : ''}.`
          : status === 'failed'
            ? `${playbook} failed: ${str(finishedRun.error_message, 'check Agent activity')}`
            : `${playbook} cancelled.`,
      );
      void client.invalidateQueries({
        predicate: q => q.queryKey[0] !== 'runs',
      });
    }
  }, [initialized, runsQuery.data, client]);

  useEffect(() => {
    if (!initialized) return;
    const events = new EventSource('/api/runs/stream');
    events.onmessage = event => {
      try {
        const update = JSON.parse(event.data) as { type?: string };
        if (update.type === 'completed' || update.type === 'failed' || update.type === 'cancelled') {
          void client.invalidateQueries();
        } else if (update.type === 'running' || update.type === 'queued' || update.type === 'research-checkpoint') {
          void client.invalidateQueries({ predicate: q => ['runs', 'industries', 'industry'].includes(String(q.queryKey[0])) });
        } else if (update.type === 'progress') {
          void client.invalidateQueries({ queryKey: ['runs'] });
        }
      } catch {
        /* ignore malformed progress events */
      }
    };
    return () => events.close();
  }, [initialized, client]);

  const refresh = () => {
    void client.invalidateQueries();
  };

  const trigger = async (playbook: string, input?: Record<string, unknown>) => {
    try {
      await post('/runs/trigger', { playbook, ...(input ? { input } : {}) });
      setNotice(`Dispatched ${playbook}. Results commit automatically as research finishes.`);
      await client.invalidateQueries();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Could not start research');
    }
  };

  const showEvidence = (type: string, id: string) => {
    setEvidence({ type, id });
    setDrawer('evidence');
  };

  const openPursuit = (id: string) => {
    setSelected(id);
    setView('Pursuits');
  };

  const openCopilot = (target?: CopilotContextTarget | null) => {
    setCopilotFocus(target ?? null);
    setDrawer('copilot');
  };

  if (profileQuery.isLoading) return <main className="loading">Loading workspace…</main>;
  if (profileQuery.error) {
    return (
      <main className="loading">
        <h1>Couldn’t open the workspace.</h1>
        <p>Check that the local server is running, then reload this page.</p>
      </main>
    );
  }
  if (!initialized) return <OnboardingWizard onDone={refresh} />;

  const region = formatTerritoryRegion(profile);
  const totals = obj(ledger.data);
  const industryList = Array.isArray(industries.data) ? rows(industries.data) : rows(obj(industries.data).industries);
  const pursuitList = Array.isArray(pursuits.data) ? rows(pursuits.data) : rows(obj(pursuits.data).pursuits);
  const briefingObj = obj(briefing.data);
  const networkObj = obj(network.data);
  const runRows = Array.isArray(runsQuery.data) ? rows(runsQuery.data) : rows(obj(runsQuery.data).runs);
  const activeRuns = runRows.filter(r => ['queued', 'running'].includes(str(r.status)));
  const counts = [
    rows(briefingObj.pursuits).length,
    industryList.length,
    pursuitList.length,
    rows(networkObj.events).length,
  ];
  const initials = str(profile.name, 'P')
    .split(/\s+/)
    .map(part => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <Mark size={18} />
          <span>
            OPPORTUNITY <b>SCOPE</b>
          </span>
        </div>
        <span className="topbar-divider" />
        <span className="topbar-operator">
          <span className="topbar-label">Base</span>
          <strong>{[profile.home_city, profile.home_state].filter(Boolean).map(String).join(', ') || region}</strong>
        </span>
        <button
          className={`simulation-pill ${activeRuns.length > 0 ? 'is-running' : ''}`}
          onClick={() => setDrawer('activity')}
        >
          <span className={`pulse ${activeRuns.length > 0 ? '' : 'pulse--idle'}`} aria-hidden="true" />
          <span>{activeRuns.length > 0 ? `Agent active (${activeRuns.length})` : 'Agent activity'}</span>
        </button>

        <span className="topbar-spacer" />

        <div className="top-actions">
          <button className="outline" onClick={() => setDrawer('profile')}>
            {str(profile.name, 'Your')} workspace · sync
          </button>
          <button className="top-metric-btn" onClick={() => setDrawer('ledger')}>
            <strong>{money(totals.cash_collected)}</strong> collected <span className="divider">/</span> {money(totals.spendable_bd_budget_usd)} budget
          </button>
          <button className="button--next button" onClick={() => openCopilot(null)}>
            Ask Scope ↗
          </button>
          <button className="avatar" aria-label="Profile and weights" onClick={() => setDrawer('profile')}>
            {initials}
          </button>
        </div>
      </header>

      <div className="workspace">
        <aside className="sidebar">
          <div className="sidebar-label">REGISTER</div>
          <nav aria-label="Main navigation">
            {views.map((item, i) => (
              <button
                key={item}
                aria-label={item}
                aria-current={view === item ? 'page' : undefined}
                className={view === item ? 'active' : ''}
                onClick={() => setView(item)}
              >
                <span className="nav-item-label">
                  <span
                    className={`lane-mark ${
                      i === 0 ? 'lane-mark--observed' : i === 1 ? 'lane-mark--plan' : i === 2 ? 'lane-mark--decision' : 'lane-mark--attention'
                    }`}
                    aria-hidden="true"
                  />
                  <span>{item}</span>
                </span>
                <span className="nav-count" aria-hidden="true">
                  {counts[i]}
                </span>
              </button>
            ))}
          </nav>

          <div className="sidebar-foot">
            <span className="meta-label">ACTIVE TERRITORY</span>
            <strong>{region}</strong>
            <p>
              {[profile.home_city, profile.home_state].filter(Boolean).map(String).join(', ') ||
                (str(profile.geography_mode) === 'us_national' ? 'Nationwide scope' : '')}
              {profile.cbsa_code ? ` · CBSA ${str(profile.cbsa_code)}` : ''}
            </p>
            <span className="connection">
              <i aria-hidden="true" />
              Local SQLite · {agentLabel}
            </span>
          </div>
        </aside>

        <main className="main">
          <CommandOmnibar
            region={region}
            onDone={refresh}
            onTrigger={name => void trigger(name)}
            onSelect={(type, id) => {
              if (type === 'companies') openPursuit(id);
              else if (type === 'industries') {
                setView('Macro & Profit Pools');
                showEvidence('industry', id);
              } else setView('Events & Network');
            }}
          />

          {notice && (
            <div className="notice" role="status">
              <span>{notice}</span>
              <button onClick={() => setNotice('')} aria-label="Dismiss">
                ×
              </button>
            </div>
          )}

          {view === 'Briefing' && (
            <BriefingView
              lowCoverage={lowCoverage}
              setLowCoverage={setLowCoverage}
              data={briefingObj}
              industries={industryList}
              region={region}
              onPursuit={openPursuit}
              onNavigate={setView}
              onScan={() => void trigger('macroScan')}
              onHunt={() => void trigger('localMarketHunt')}
              onScout={() => void trigger('eventScout')}
            />
          )}
          {view === 'Macro & Profit Pools' && (
            <MacroRadarView
              industries={industryList}
              onEvidence={showEvidence}
              onScan={() => void trigger('macroScan')}
              onResearch={(playbook, industryId) => trigger(playbook, { industry_id: industryId })}
              onChallenge={(industryId, industryName) =>
                openCopilot({
                  subject_type: 'industry',
                  subject_id: industryId,
                  label: industryName,
                  initialPrompt: `Challenge the ${industryName} sector thesis for my capabilities and local market. Where do profits actually sit, and why might buyers refuse to pay?`,
                })
              }
            />
          )}
          {view === 'Pursuits' && (
            <PursuitsView
              pursuits={pursuitList}
              industries={industryList}
              region={region}
              selected={selected}
              setSelected={setSelected}
              onEvidence={showEvidence}
              onChallenge={(companyId, companyName) =>
                openCopilot({
                  subject_type: 'company',
                  subject_id: companyId,
                  label: companyName,
                  initialPrompt: `Red-team ${companyName} as a near-term pursuit. What are the strongest reasons they won't buy, who actually holds budget authority, and what is my sharpest handshake angle?`,
                })
              }
              onHunt={() => void trigger('localMarketHunt')}
            />
          )}
          {view === 'Events & Network' && (
            <EventsNetworkView
              data={networkObj}
              onScout={() => void trigger('eventScout')}
              onPursuit={openPursuit}
            />
          )}
        </main>
      </div>

      {drawer === 'evidence' && <EvidenceDrawer subject={evidence} onClose={() => setDrawer('')} />}
      {drawer === 'ledger' && <CashLedgerDrawer onClose={() => setDrawer('')} />}
      {drawer === 'profile' && <ProfileSettingsDrawer profile={profile} onClose={() => setDrawer('')} />}
      {drawer === 'copilot' && <CopilotDrawer focus={copilotFocus} onClose={() => setDrawer('')} />}
      {drawer === 'activity' && <Activity agentLabel={agentLabel} onClose={() => setDrawer('')} />}
    </div>
  );
}

function Activity({ agentLabel, onClose }: { agentLabel: string; onClose: () => void }) {
  const client = useQueryClient();
  const { data } = useQuery({ queryKey: ['runs'], queryFn: () => api('/runs'), refetchInterval: 2500 });
  const runs = Array.isArray(data) ? rows(data) : rows(obj(data).runs);

  const cancelRun = async (id: string) => {
    await post(`/runs/${encodeURIComponent(id)}/cancel`, {});
    await client.invalidateQueries({ queryKey: ['runs'] });
  };

  return (
    <div className="drawer-backdrop" onMouseDown={onClose}>
      <aside className="drawer" role="dialog" aria-label="Agent activity" onMouseDown={e => e.stopPropagation()}>
        <div className="drawer-title">
          <h2>Agent activity</h2>
          <button className="icon-button" onClick={onClose} aria-label="Close agent activity">
            ×
          </button>
        </div>
        <p className="drawer-intro">Autonomous {agentLabel} runs commit validated citations and records directly to SQLite.</p>
        {runs.length ? (
          runs.map((r, n) => {
            const status = str(r.status);
            const active = status === 'running' || status === 'queued';
            const tone =
              status === 'completed'
                ? 'badge--pass'
                : status === 'failed'
                  ? 'badge--alert'
                  : active
                    ? 'badge--observed'
                    : '';
            return (
              <div className="opp-card" key={str(r.id, String(n))}>
                <div className="opp-head">
                  <strong className="mono">{str(r.playbook)}</strong>
                  <div className="opp-controls">
                    {r.records_written != null && Number(r.records_written) > 0 && (
                      <span className="mono muted">{str(r.records_written)} rec</span>
                    )}
                    {r.tokens_used != null && <span className="mono muted">{Number(r.tokens_used).toLocaleString()} tok</span>}
                    <span className={`badge ${tone}`}>{status}</span>
                    {active && (
                      <button className="outline" onClick={() => void cancelRun(str(r.id))}>
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
                <p>{str(r.error_message ?? r.result_summary ?? r.prompt_summary ?? status)}</p>
                {!!r.error_message && !!r.result_summary && <p>{str(r.result_summary)}</p>}
              </div>
            );
          })
        ) : (
          <p className="empty-inline">No research runs yet.</p>
        )}
      </aside>
    </div>
  );
}
