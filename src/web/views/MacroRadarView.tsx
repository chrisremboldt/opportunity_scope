import { FormEvent, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { IndustryResearch } from '../../shared/types';
import { api, obj, post, rows, Row, str } from '../client';
import GrowthHealthPlot from '../components/GrowthHealthPlot';
import ScoreBadge from '../components/ScoreBadge';

type IndustryPlaybook = keyof IndustryResearch['active'];
type ResearchState = 'complete' | 'running' | 'queued' | 'missing' | 'searched';
type Milestone = { label: string; state: ResearchState; text: string };

const researchLabels = ['Macro scan', 'Deep dive', 'Value chain', 'Local opportunities'] as const;

const emptyResearch: IndustryResearch = {
  scanned: false, deepDive: false, valueChainNodes: 0,
  localOpportunities: 0, localHuntCompleted: false, active: {},
};

function researchFor(industry: Row): IndustryResearch | undefined {
  return industry.research as IndustryResearch | undefined;
}

function milestones(research: IndustryResearch): Milestone[] {
  const { active, scanned, deepDive, valueChainNodes, localOpportunities, localHuntCompleted } = research;
  const stages: Array<Milestone & { active?: IndustryResearch['active'][IndustryPlaybook] }> = [
    { label: researchLabels[0], state: scanned ? 'complete' : 'missing', text: scanned ? 'Scanned' : 'Unscanned', active: active.macroScan },
    { label: researchLabels[1], state: deepDive ? 'complete' : 'missing', text: deepDive ? 'Done' : 'Missing', active: active.industryDeepDive },
    {
      label: researchLabels[2], state: valueChainNodes ? 'complete' : 'missing',
      text: valueChainNodes ? `${valueChainNodes} ${valueChainNodes === 1 ? 'role' : 'roles'}` : 'Unmapped', active: active.industryDeepDive,
    },
    {
      label: researchLabels[3], state: localOpportunities ? 'complete' : localHuntCompleted ? 'searched' : 'missing',
      text: localOpportunities ? `${localOpportunities} found` : localHuntCompleted ? '0 found' : 'Unsearched', active: active.localMarketHunt,
    },
  ];
  return stages.map(({ active: runState, ...stage }) => (
    runState && stage.state === 'missing'
      ? { ...stage, state: runState, text: runState === 'running' ? 'Running' : 'Queued' }
      : stage
  ));
}

function ResearchStatus({ milestone }: { milestone: Milestone }) {
  return (
    <span className={`research-status research-status--${milestone.state}`}>
      <span className="research-status-mark" aria-hidden="true">
        {milestone.state === 'complete' ? '✓' : milestone.state === 'searched' ? '○' : milestone.state === 'missing' ? '–' : '·'}
      </span>
      {milestone.text}
    </span>
  );
}

function IndustryDetail({
  id,
  initialIndustry,
  onEvidence,
  onResearch,
  onChallenge,
  onDismissed,
  onClose,
}: {
  id: string;
  initialIndustry: Row;
  onEvidence: (type: string, id: string) => void;
  onResearch: (playbook: IndustryPlaybook, id: string) => Promise<void>;
  onChallenge: (industryId: string, industryName: string) => void;
  onDismissed: () => void;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const { data } = useQuery({
    queryKey: ['industry', id],
    queryFn: () => api(`/industries/${encodeURIComponent(id)}`),
  });
  const [pending, setPending] = useState<IndustryPlaybook | null>(null);
  const pendingAction = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.closest('section')?.scrollIntoView({ block: 'start' });
  }, [id]);
  const detail = obj(data);
  const industry = detail.industry ? obj(detail.industry) : initialIndustry;
  const nodes = rows(detail.value_chain_nodes);
  const segments = rows(detail.buyer_segments);
  const name = str(industry.name, 'Industry');
  const currentResearch = researchFor(initialIndustry) ?? researchFor(industry);
  const research = currentResearch ?? emptyResearch;
  const mapped = research.valueChainNodes > 0;
  const searched = research.localHuntCompleted || research.localOpportunities > 0;
  const steps = [
    {
      playbook: 'macroScan', title: 'Macro scan',
      action: research.scanned ? 'Refresh macro scan' : 'Scan this industry',
      blocked: '',
      description: research.scanned ? 'Industry scanned' : 'Research growth, financial health and demand.',
    },
    {
      playbook: 'industryDeepDive', title: 'Deep dive & value chain',
      action: research.deepDive && mapped ? 'Refresh deep dive & map' : 'Run deep dive & map value chain',
      blocked: research.scanned ? '' : 'Complete the macro scan first.',
      description: research.deepDive && mapped
        ? `Deep dive complete · ${research.valueChainNodes} ${research.valueChainNodes === 1 ? 'role' : 'roles'} mapped`
        : 'Map companies serving this industry, companies serving those suppliers, and where profit pools sit.',
    },
    {
      playbook: 'localMarketHunt', title: 'Local opportunities',
      action: searched ? 'Search again' : 'Find local opportunities',
      blocked: research.scanned && research.deepDive && mapped ? '' : 'Complete the deep dive and value chain map first.',
      description: searched
        ? `${research.localOpportunities} local ${research.localOpportunities === 1 ? 'opportunity' : 'opportunities'} found`
        : 'Find potential buyers and opportunities in your region.',
    },
  ] as const;
  const nextStep = steps.find(step => !step.blocked && (
    step.playbook === 'macroScan' ? !research.scanned
      : step.playbook === 'industryDeepDive' ? !research.deepDive || !mapped : !searched
  ));

  const dispatchResearch = async (playbook: IndustryPlaybook) => {
    if (pendingAction.current) return;
    pendingAction.current = true;
    setPending(playbook);
    try {
      await onResearch(playbook, id);
    } finally {
      pendingAction.current = false;
      setPending(null);
    }
  };

  const dismissIndustry = async () => {
    const reason = window.prompt(`Why dismiss "${name}"? (Feeds adaptive negative memory so future scans skip it)`);
    if (reason === null || !reason.trim()) return;
    await api(`/industries/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ operator_status: 'dismissed', dismissal_reason: reason.trim() }),
    });
    await client.invalidateQueries();
    onDismissed();
  };

  return (
    <section className="panel industry-detail" id={`industry-detail-${id}`}>
      <div className="section-heading">
        <div>
          <p className="eyebrow">VALUE CHAIN & PROFIT POOLS</p>
          <h2 ref={heading} tabIndex={-1}>{name}</h2>
        </div>
        <button className="icon-button" aria-label="Close industry detail" onClick={onClose}>
          ×
        </button>
      </div>
      <p className="section-copy">{str(industry.summary_thesis, str(industry.description))}</p>
      {currentResearch ? <ol className="industry-research-steps" aria-label={`Research steps for ${name}`}>
        {steps.map((step, index) => {
          const active = research.active[step.playbook];
          const status = active === 'running' ? 'Running…' : active === 'queued' ? 'Queued…' : pending === step.playbook ? 'Starting…' : '';
          const hintId = `research-step-${step.playbook}-${id}`;
          return (
            <li className="industry-research-step" key={step.playbook}>
              <h3><span aria-hidden="true">{index + 1}</span>{step.title}</h3>
              <p id={hintId}>{step.blocked || step.description}</p>
              <button
                className={nextStep === step ? 'primary' : 'outline'}
                disabled={Boolean(step.blocked || pending || active)}
                aria-describedby={hintId}
                type="button"
                onClick={() => void dispatchResearch(step.playbook)}
              >
                {status || step.action}
              </button>
            </li>
          );
        })}
      </ol> : <p className="empty-inline">Research status is unavailable. Reload the app to try again.</p>}
      <div className="inline-actions">
        <button className="outline" onClick={() => onChallenge(id, name)}>
          Challenge thesis ↗
        </button>
        <button className="outline" onClick={() => onEvidence('industry', id)}>
          View evidence
        </button>
        <button className="outline" onClick={() => void dismissIndustry()}>
          Dismiss sector
        </button>
      </div>
      <div className="detail-columns">
        <div>
          <h3 className="meta-label">Value chain & profit pools</h3>
          {nodes.length ? (
            <div className="register-list">
              {nodes.map((node, n) => (
                <div className="list-row" key={str(node.id, String(n))}>
                  <div>
                    <strong>{str(node.role_name)}</strong>
                    <p>
                      <span className="mono">
                        {str(node.margin_profile, 'unknown')} margin
                        {node.pricing_power && node.pricing_power !== 'unknown' ? ` · ${str(node.pricing_power)} pricing power` : ''}
                      </span>
                      {node.bottleneck_summary ? ` · ${str(node.bottleneck_summary)}` : ''}
                    </p>
                    {Boolean(node.who_pays_them || node.who_they_pay) && (
                      <small className="muted">
                        {node.who_pays_them ? `Paid by: ${str(node.who_pays_them)}` : ''}
                        {node.who_pays_them && node.who_they_pay ? ' · ' : ''}
                        {node.who_they_pay ? `Pays: ${str(node.who_they_pay)}` : ''}
                      </small>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="empty-inline">Map this industry to identify which value-chain roles capture margin and where funded work bottlenecks.</p>
          )}
        </div>
        <div>
          <h3 className="meta-label">Buyer segments</h3>
          {segments.length ? (
            <div className="register-list">
              {segments.map((segment, n) => (
                <div className="list-row" key={str(segment.id, String(n))}>
                  <div>
                    <strong>{str(segment.name)}</strong>
                    <p>{str(segment.growth_stress_summary ?? segment.recommended_initial_offer, 'Procurement & stress profile recorded')}</p>
                    {Boolean(segment.typical_revenue_range || segment.typical_employee_range) && (
                      <small className="mono muted">
                        {[segment.typical_revenue_range, segment.typical_employee_range].filter(Boolean).map(String).join(' · ')}
                      </small>
                    )}
                  </div>
                  <div className="opp-controls">
                    {segment.score_0_to_100 != null && <ScoreBadge score={segment.score_0_to_100} coverage={segment.coverage_0_to_1} />}
                    {!!segment.procurement_friction && segment.procurement_friction !== 'unknown' && (
                      <span className="badge">{str(segment.procurement_friction).replaceAll('_', ' ')}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="empty-inline">No buyer segments mapped yet.</p>
          )}
        </div>
      </div>
      <div className="counter-thesis">
        <span className="meta-label">COUNTER-THESIS · REASONS NOT TO ENTER</span>
        <p>{str(industry.counter_thesis, 'Run a value-chain deep dive to surface margin traps, procurement friction, and disconfirming evidence.')}</p>
      </div>
    </section>
  );
}

export default function MacroRadarView({
  industries,
  onEvidence,
  onScan,
  onResearch,
  onChallenge,
}: {
  industries: Row[];
  onEvidence: (type: string, id: string) => void;
  onScan: () => void;
  onResearch: (playbook: IndustryPlaybook, id: string) => Promise<void>;
  onChallenge: (industryId: string, industryName: string) => void;
}) {
  const client = useQueryClient();
  const [selected, setSelected] = useState('');
  const [sortBy, setSortBy] = useState<'score' | 'margin' | 'growth' | 'name'>('name');
  const [filter, setFilter] = useState('all');
  const [customName, setCustomName] = useState('');
  const [customNaics, setCustomNaics] = useState('');
  const [customDesc, setCustomDesc] = useState('');
  const [addingIndustry, setAddingIndustry] = useState(false);
  const [customError, setCustomError] = useState('');

  const addCustomIndustry = async (event: FormEvent) => {
    event.preventDefault();
    if (!customName.trim() || addingIndustry) return;
    setAddingIndustry(true);
    setCustomError('');
    try {
      const naicsList = customNaics
        .split(/[\s,;]+/)
        .map(code => code.trim())
        .filter(Boolean);
      const created = obj(
        await post('/industries', {
          name: customName.trim(),
          ...(customDesc.trim() ? { description: customDesc.trim() } : {}),
          ...(naicsList.length > 0 ? { naics_codes: naicsList } : {}),
          category_type: naicsList.length === 1 ? 'naics_sector' : 'custom_cross_naics',
        }),
      );
      setCustomName('');
      setCustomNaics('');
      setCustomDesc('');
      await client.invalidateQueries({ queryKey: ['industries'] });
      if (created.id) setSelected(str(created.id));
    } catch (e) {
      setCustomError(e instanceof Error ? e.message : 'Could not add custom industry');
    } finally {
      setAddingIndustry(false);
    }
  };
  const selectedIndustry = industries.find(industry => industry.id === selected);
  const coverage = industries.map(researchFor).filter((research): research is IndustryResearch => Boolean(research));
  const coverageAvailable = coverage.length === industries.length;
  const coverageTotals = [
    { label: 'Scanned', count: coverage.filter(research => research.scanned).length },
    { label: 'Deep dives', count: coverage.filter(research => research.deepDive).length },
    { label: 'Value chains mapped', count: coverage.filter(research => research.valueChainNodes > 0).length },
    { label: 'With local opportunities', count: coverage.filter(research => research.localOpportunities > 0).length },
  ];

  const sorted = industries.filter(industry => {
    const research = researchFor(industry);
    if (!research) return filter === 'all';
    if (filter === 'unscanned') return !research.scanned;
    if (filter === 'unmapped') return !research.deepDive || !research.valueChainNodes;
    if (filter === 'unsearched') return !research.localHuntCompleted && !research.localOpportunities;
    if (filter === 'ready') return research.deepDive && research.valueChainNodes > 0 &&
      !research.localHuntCompleted && !research.localOpportunities && !research.active.localMarketHunt;
    if (filter === 'local') return research.localOpportunities > 0;
    return true;
  }).sort((a, b) => {
    if (sortBy === 'score') return (Number(b.score_0_to_100 ?? -1) - Number(a.score_0_to_100 ?? -1)) || str(a.name).localeCompare(str(b.name));
    if (sortBy === 'margin') return (Number(b.operating_margin_pct ?? -999) - Number(a.operating_margin_pct ?? -999)) || str(a.name).localeCompare(str(b.name));
    if (sortBy === 'growth') return (Number(b.revenue_growth_realized_pct ?? -999) - Number(a.revenue_growth_realized_pct ?? -999)) || str(a.name).localeCompare(str(b.name));
    return str(a.name).localeCompare(str(b.name));
  });

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">ECONOMIC RADAR</p>
          <h1>
            Macro & profit pools<span className="heading-dot">.</span>
          </h1>
          <p>Separate realized operating health and funded customer backlogs from growth projections and capital hype.</p>
        </div>
        <button className="primary" onClick={onScan}>
          Scan all industries ↗
        </button>
      </div>

      <section className="panel industry-coverage-overview" aria-labelledby="industry-coverage-title">
        <div className="section-heading">
          <h2 id="industry-coverage-title">Research coverage</h2>
          <a href="#industry-register">See industry coverage ↓</a>
        </div>
        <ul className="industry-coverage-totals" aria-label="Industry research coverage">
          {coverageTotals.map(({ label, count }) => (
            <li key={label}>
              <span>{label}</span>
              <div><strong>{coverageAvailable ? count : '—'}</strong><small> / {industries.length}</small></div>
              {coverageAvailable && <progress aria-hidden="true" max={Math.max(industries.length, 1)} value={count} />}
            </li>
          ))}
        </ul>
      </section>

      <div className="macro-grid">
        <section className="panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">TWO INDEPENDENT AXES</p>
              <h2>Growth × financial health</h2>
            </div>
          </div>
          <GrowthHealthPlot industries={industries} selectedId={selected} onSelect={setSelected} />
        </section>

        <section className="panel thesis">
          <p className="eyebrow">ANALYTICAL GUARDRAILS</p>
          <h2>Growth is not customer cash flow.</h2>
          <p>Prioritize value-chain participants overwhelmed by funded customer work with accessible local authority.</p>
          <div className="thesis-line">
            <span className="lane-mark lane-mark--plan" aria-hidden="true" /> Separate forecasts from realized actuals
          </div>
          <div className="thesis-line">
            <span className="lane-mark lane-mark--observed" aria-hidden="true" /> Follow profit pools downstream of capex
          </div>
          <div className="thesis-line">
            <span className="lane-mark lane-mark--attention" aria-hidden="true" /> Expose reasons not to enter every sector
          </div>
        </section>
      </div>

      {selectedIndustry && (
        <IndustryDetail
          key={selected}
          id={selected}
          initialIndustry={selectedIndustry}
          onEvidence={onEvidence}
          onResearch={onResearch}
          onChallenge={onChallenge}
          onDismissed={() => setSelected('')}
          onClose={() => {
            setSelected('');
            document.getElementById(`industry-row-${selected}`)?.focus();
          }}
        />
      )}

      <section className="panel industry-panel" id="industry-register" tabIndex={-1}>
        <div className="section-heading">
          <div>
            <h2>
              Industries <span className="count">{industries.length}</span>
            </h2>
          </div>
        </div>
        <details className="dossier-section" style={{ marginTop: 10 }}>
          <summary>+ Add custom industry</summary>
          <form onSubmit={e => void addCustomIndustry(e)}>
            <div className="inline-form">
              <label style={{ flex: 2, minWidth: 200 }}>
                Industry name
                <input
                  required
                  value={customName}
                  onChange={e => setCustomName(e.target.value)}
                  placeholder="e.g. Specialty Trade Contractor Software or Cold-Chain Logistics"
                />
              </label>
              <label style={{ flex: 1, minWidth: 160 }}>
                NAICS codes
                <input
                  value={customNaics}
                  onChange={e => setCustomNaics(e.target.value)}
                  placeholder="Optional, e.g. 238210, 541511"
                />
              </label>
            </div>
            <label>
              Description
              <input
                value={customDesc}
                onChange={e => setCustomDesc(e.target.value)}
                placeholder="Optional scope note — companies in this vertical, or vendors serving them"
              />
            </label>
            {customError && <p className="error">{customError}</p>}
            <div>
              <button className="outline" disabled={addingIndustry}>
                {addingIndustry ? 'Adding…' : 'Add industry'}
              </button>
            </div>
          </form>
        </details>
        <div className="industry-register-controls">
          <div className="segmented-filters" aria-label="Sort industries">
            {(
              [
                ['name', 'A–Z'],
                ['score', 'Macro score'],
                ['margin', 'Operating margin'],
                ['growth', 'Realized growth'],
              ] as const
            ).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={sortBy === key} onClick={() => setSortBy(key)}>
                {label}
              </button>
            ))}
          </div>
          <label className="industry-coverage-filter">
            <span>Show</span>
            <select aria-label="Filter by research coverage" value={filter} disabled={!coverageAvailable} onChange={event => setFilter(event.currentTarget.value)}>
              <option value="all">All industries</option>
              <option value="unscanned">Needs macro scan</option>
              <option value="unmapped">Needs deep dive or map</option>
              <option value="unsearched">Needs local search</option>
              <option value="ready">Ready for local hunt</option>
              <option value="local">Has local opportunities</option>
            </select>
          </label>
        </div>
        <div className="industry-table">
          <div className="table-head" aria-hidden="true">
            <span className="industry-table-name">Industry</span>
            <div className="industry-research-cells">
              {researchLabels.map(label => <span key={label}>{label}</span>)}
            </div>
            <span className="industry-metrics">Actuals / forecast</span>
            <span className="industry-assessment">Assessment</span>
            <span className="industry-evidence">Evidence</span>
          </div>
          {!sorted.length && <p className="empty-inline">No industries match this view.</p>}
          {sorted.map((i, n) => {
            const id = str(i.id, String(n));
            const research = researchFor(i);
            return (
              <div className="industry-row" key={id}>
                <div className="industry-table-name">
                  <button
                    className="industry-name"
                    id={`industry-row-${id}`}
                    aria-expanded={selected === id}
                    aria-controls={selected === id ? `industry-detail-${id}` : undefined}
                    onClick={() => {
                      if (selected === id) {
                        document.getElementById(`industry-detail-${id}`)?.querySelector('h2')?.focus();
                      } else {
                        setSelected(id);
                      }
                    }}
                  >
                    {str(i.name)}
                  </button>
                  <p>{str(i.summary_thesis || i.description)}</p>
                </div>
                {research ? <dl className="industry-research-cells">
                  {milestones(research).map(milestone => (
                    <div key={milestone.label}>
                      <dt>{milestone.label}</dt>
                      <dd><ResearchStatus milestone={milestone} /></dd>
                    </div>
                  ))}
                </dl> : <p className="industry-research-unavailable muted">Research status unavailable</p>}
                <div className="industry-metrics">
                  <span>
                    Growth: {i.revenue_growth_realized_pct != null ? `${str(i.revenue_growth_realized_pct)}% real` : '—'}
                    {i.employment_growth_forecast_pct != null ? ` / ${str(i.employment_growth_forecast_pct)}% est` : ''}
                  </span>
                  <small>
                    Margin: {i.operating_margin_pct != null ? `${str(i.operating_margin_pct)}%` : '—'}
                    {i.backlog_months != null ? ` · ${str(i.backlog_months)}m backlog` : ''}
                    {i.local_location_quotient != null ? ` · LQ ${str(i.local_location_quotient)}` : ''}
                  </small>
                </div>
                <div className="industry-assessment">
                  <ScoreBadge
                    score={i.score_0_to_100 ?? i.score}
                    coverage={i.coverage_0_to_1 ?? i.coverage}
                    isOverride={i.is_manual_override}
                    overrideReason={i.override_reason}
                  />
                </div>
                <button className="link-button industry-evidence" onClick={() => onEvidence('industry', id)}>
                  Evidence ↗
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}
