import { obj, Row, rows, str } from '../client';
import ScoreBadge from '../components/ScoreBadge';

export default function BriefingView({
  data,
  industries,
  region,
  lowCoverage,
  setLowCoverage,
  onPursuit,
  onNavigate,
  onScan,
  onHunt,
  onScout,
}: {
  lowCoverage: boolean;
  setLowCoverage: (value: boolean) => void;
  data: Row;
  industries: Row[];
  region: string;
  onPursuit: (id: string) => void;
  onNavigate: (view: string) => void;
  onScan: () => void;
  onHunt: () => void;
  onScout: () => void;
}) {
  const pursuits = rows(data.pursuits ?? data.handshakes);
  const events = rows(data.events);
  const followups = rows(data.followups);
  const signals = rows(data.signals);

  const totalIndustries = industries.length;
  const scannedCount = industries.filter(ind => {
    const r = obj(ind.research);
    return Boolean(r.scanned) || ind.research_depth === 'scanned' || ind.research_depth === 'deep_dived';
  }).length;
  const mappedCount = industries.filter(ind => {
    const r = obj(ind.research);
    return Number(r.valueChainNodes ?? 0) > 0 || Boolean(r.deepDive) || ind.research_depth === 'deep_dived';
  }).length;
  const scanActive = industries.some(ind => {
    const active = obj(obj(ind.research).active);
    return active.macroScan === 'running' || active.macroScan === 'queued';
  });
  const needsInitialScan = scannedCount === 0 && pursuits.length === 0;

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">FIELD BRIEFING · {region.toUpperCase()}</p>
          <h1>
            Today’s briefing<span className="heading-dot">.</span>
          </h1>
          <p>Reachable buyers, rooms with decision-makers, due follow-ups, and newly observed market claims.</p>
        </div>
        <div className="heading-actions">
          {needsInitialScan ? (
            <>
              <button className="primary" disabled={scanActive} onClick={onScan}>
                {scanActive ? 'Scanning industries…' : '1. Scan industries (Census + Macro) ↗'}
              </button>
              <button className="outline" onClick={onHunt}>
                Hunt {region} buyers ↗
              </button>
            </>
          ) : (
            <button className="primary" onClick={onHunt}>
              Hunt {region} buyers ↗
            </button>
          )}
          <button className="outline" onClick={() => onNavigate('Pursuits')}>
            Explore pursuits ↗
          </button>
        </div>
      </div>

      <section className="panel" style={{ marginBottom: 16 }} aria-labelledby="lead-funnel-heading">
        <div className="section-heading">
          <div>
            <p className="eyebrow">HOW TO GENERATE LEADS · 3-STEP FUNNEL</p>
            <h2 id="lead-funnel-heading">How to generate leads</h2>
          </div>
          <span className="mono muted" style={{ fontSize: 11.5 }}>
            {scannedCount}/{totalIndustries} scanned · {mappedCount} mapped · {pursuits.length} {pursuits.length === 1 ? 'pursuit' : 'pursuits'}
          </span>
        </div>
        <ol className="industry-research-steps" aria-label="How to generate leads">
          <li className="industry-research-step">
            <h3>
              <span aria-hidden="true">1</span>
              Discover thriving industries
            </h3>
            <p>
              <strong>{scannedCount} / {totalIndustries} scanned</strong> — Pull Census County Business Patterns establishment &amp; payroll density plus realized industry growth, operating margins, and funded customer backlogs.
            </p>
            {scannedCount === 0 ? (
              <button type="button" className="primary" disabled={scanActive} onClick={onScan}>
                {scanActive ? 'Scanning industries…' : '1. Scan industries (Census + Macro) ↗'}
              </button>
            ) : (
              <button type="button" className="outline" onClick={() => onNavigate('Macro & Profit Pools')}>
                View Macro Radar ↗
              </button>
            )}
          </li>
          <li className="industry-research-step">
            <h3>
              <span aria-hidden="true">2</span>
              Map ecosystem (“who serves whom”)
            </h3>
            <p>
              <strong>{mappedCount} value {mappedCount === 1 ? 'chain' : 'chains'} mapped</strong> — Map companies serving thriving industries—and companies serving <em>those</em> companies—to isolate urgent, funded profit pools.
            </p>
            <button
              type="button"
              className={scannedCount > 0 && mappedCount === 0 ? 'primary' : 'outline'}
              onClick={() => onNavigate('Macro & Profit Pools')}
            >
              2. Map value chains &amp; profit pools →
            </button>
          </li>
          <li className="industry-research-step">
            <h3>
              <span aria-hidden="true">3</span>
              Find reachable companies
            </h3>
            <p>
              <strong>{pursuits.length} {pursuits.length === 1 ? 'pursuit' : 'pursuits'}</strong> — Identify reachable accounts and decision-makers with buying authority across {region}.
            </p>
            <button
              type="button"
              className={!needsInitialScan && mappedCount > 0 && pursuits.length === 0 ? 'primary' : 'outline'}
              onClick={onHunt}
            >
              Hunt {region} buyers ↗
            </button>
          </li>
        </ol>
      </section>

      <div className="briefing-grid">
        <section className="panel featured">
          <div className="section-heading">
            <div>
              <p className="eyebrow magenta">NEXT CONVERSATIONS</p>
              <h2>Handshake opportunities</h2>
            </div>
            <span className="count">{pursuits.length}</span>
          </div>
          <p className="section-copy">Ranked by decision-maker access, local practicality, buyer capacity, and evidence coverage.</p>
          <label className="coverage-toggle">
            <input type="checkbox" checked={lowCoverage} onChange={e => setLowCoverage(e.target.checked)} /> Include low-coverage / needs signal
          </label>
          {pursuits.length ? (
            <div className="register-list">
              {pursuits.map((p, n) => (
                <button className="pursuit-row" key={str(p.id, String(n))} onClick={() => onPursuit(str(p.id))}>
                  <span className="row-index">{String(n + 1).padStart(2, '0')}</span>
                  <span className="row-content">
                    <strong>{str(p.name ?? p.company_name, 'Pursuit')}</strong>
                    <span className="row-subline">
                      <span>{[p.city, p.state].filter(Boolean).map(String).join(', ') || 'Location unverified'}</span>
                      {p.geographic_tier != null && <span className="mono">· Tier {str(p.geographic_tier)}</span>}
                      {!!p.primary_person_name && (
                        <span>
                          · <strong>{str(p.primary_person_name)}</strong>
                          {p.primary_person_role ? ` (${str(p.primary_person_role)})` : ''}
                        </span>
                      )}
                    </span>
                    <small>{str(p.next_action ?? p.why_now_summary, 'Open dossier to review access path and verification step')}</small>
                  </span>
                  <ScoreBadge score={p.score_0_to_100 ?? p.handshake_score} coverage={p.coverage_0_to_1 ?? p.coverage} />
                  <span className="row-arrow" aria-hidden="true">
                    ↗
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <span className="empty-symbol">◎</span>
              <h3>{needsInitialScan ? 'Start with Step 1: scan thriving industries.' : 'Your next handshake starts here.'}</h3>
              <p>
                {needsInitialScan
                  ? `Scan Census + macro actuals first so your ${region} buyer hunt targets thriving profit pools, or drop a firsthand lead in the command bar above.`
                  : `Drop a firsthand lead into the command bar above or run an autonomous ${region} buyer hunt.`}
              </p>
              {needsInitialScan ? (
                <div className="inline-actions" style={{ justifyContent: 'center' }}>
                  <button className="primary" disabled={scanActive} onClick={onScan}>
                    {scanActive ? 'Scanning industries…' : '1. Scan industries (Census + Macro) ↗'}
                  </button>
                  <button className="outline" onClick={onHunt}>
                    Hunt {region} buyers anyway ↗
                  </button>
                </div>
              ) : (
                <button className="primary" onClick={onHunt}>
                  Hunt {region} buyers ↗
                </button>
              )}
            </div>
          )}
        </section>

        <div className="briefing-side">
          <section className="panel">
            <div className="section-heading">
              <div>
                <p className="eyebrow">GET IN THE ROOM</p>
                <h2>Upcoming events</h2>
              </div>
              <button className="link-button" onClick={() => onNavigate('Events & Network')}>
                View all ↗
              </button>
            </div>
            {events.length ? (
              <div className="register-list">
                {events.slice(0, 4).map((e, n) => (
                  <div className="list-row" key={str(e.id, String(n))}>
                    <div>
                      <strong>{str(e.title)}</strong>
                      <p className="mono">
                        {str(e.local_date, 'Date unverified')} · {[e.city, e.state].filter(Boolean).map(String).join(', ')}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div>
                <p className="empty-inline">No verified upcoming events on the calendar yet.</p>
                <button className="text-button" onClick={onScout}>
                  Scout local associations & events →
                </button>
              </div>
            )}
          </section>

          <section className="panel">
            <div className="section-heading">
              <div>
                <p className="eyebrow">NEXT QUESTIONS & ACTIONS</p>
                <h2>Follow-ups</h2>
              </div>
              <span className="count">{followups.length}</span>
            </div>
            {followups.length ? (
              <div className="register-list">
                {followups.slice(0, 6).map((f, n) => {
                  const companyId = str(f.company_id);
                  const content = (
                    <div>
                      {!!f.company_name && <span className="meta-label">{str(f.company_name)}</span>}
                      <strong>{str(f.next_action ?? f.follow_up_action)}</strong>
                      {!!(f.next_action_due_at ?? f.follow_up_due_at) && (
                        <p className="mono">{str(f.next_action_due_at ?? f.follow_up_due_at).slice(0, 10)}</p>
                      )}
                    </div>
                  );
                  return companyId ? (
                    <button key={str(f.id, String(n))} className="list-row" onClick={() => onPursuit(companyId)}>
                      {content}
                      <span className="row-arrow" aria-hidden="true">
                        ↗
                      </span>
                    </button>
                  ) : (
                    <div className="list-row" key={str(f.id, String(n))}>
                      {content}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="empty-inline">No open follow-ups due. Actions from pursuits and conversations appear here.</p>
            )}
          </section>

          {signals.length > 0 && (
            <section className="panel">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">ATTRIBUTABLE EVIDENCE</p>
                  <h2>Recent signals</h2>
                </div>
                <span className="count">{signals.length}</span>
              </div>
              <div className="register-list">
                {signals.slice(0, 4).map((sig, n) => (
                  <div className="list-row" key={str(sig.id, String(n))}>
                    <div>
                      <span className="badge">{str(sig.claim_type, 'claim').replaceAll('_', ' ')}</span>
                      <p>{str(sig.statement)}</p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
