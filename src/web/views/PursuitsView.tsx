import { useState } from 'react';
import { Row, num, str } from '../client';
import ScoreBadge from '../components/ScoreBadge';
import PursuitDossier from '../components/PursuitDossier';

export default function PursuitsView({
  pursuits,
  industries,
  region,
  selected,
  setSelected,
  onEvidence,
  onChallenge,
  onHunt,
}: {
  pursuits: Row[];
  industries: Row[];
  region: string;
  selected: string;
  setSelected: (id: string) => void;
  onEvidence: (type: string, id: string) => void;
  onChallenge: (companyId: string, companyName: string) => void;
  onHunt: () => void;
}) {
  const [filter, setFilter] = useState('');
  const [tierFilter, setTierFilter] = useState<string>('all');
  const [authorityFilter, setAuthorityFilter] = useState<string>('all');
  const [industryFilter, setIndustryFilter] = useState<string>('');
  const [stageFilter, setStageFilter] = useState<string>('');
  const [minCoveragePct, setMinCoveragePct] = useState<string>('0');

  const visible = pursuits.filter(p => {
    const matchesText =
      !filter.trim() ||
      str(p.name).toLowerCase().includes(filter.toLowerCase()) ||
      str(p.city).toLowerCase().includes(filter.toLowerCase());
    if (!matchesText) return false;
    if (tierFilter === 'pinned' && p.operator_status !== 'pinned' && p.operator_status !== 'active_pursuit') return false;
    if (['1', '2', '3', '4'].includes(tierFilter) && Number(p.geographic_tier) !== Number(tierFilter)) return false;
    if (authorityFilter === 'local' && !['hq', 'regional_office_with_authority'].includes(str(p.facility_role)) && !['confirmed', 'likely'].includes(str(p.local_purchasing_authority))) {
      return false;
    }
    if (authorityFilter === 'branch' && p.facility_role !== 'branch_no_authority') return false;
    if (industryFilter && str(p.industry_id) !== industryFilter) return false;
    if (stageFilter && str(p.primary_opportunity_stage) !== stageFilter) return false;
    const minCov = Number(minCoveragePct) / 100;
    if (minCov > 0 && num(p.coverage_0_to_1) < minCov) return false;
    return true;
  });

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">UNIFIED DOSSIERS · {region.toUpperCase()}</p>
          <h1>
            Pursuits<span className="heading-dot">.</span>
          </h1>
          <p>Keep the company, decision-makers, warm paths, disconfirming evidence, and deal ledger in one place.</p>
        </div>
        <button className="primary" onClick={onHunt}>
          Hunt local buyers ↗
        </button>
      </div>

      <div className={`pursuits-layout ${selected ? 'has-selection' : ''}`}>
        <section className="panel">
          <div className="section-heading">
            <h2>
              Companies <span className="count">{visible.length}</span>
            </h2>
          </div>

          <div className="segmented-filters" role="group" aria-label="Pursuit tier filter">
            {[
              ['all', `All (${pursuits.length})`],
              ['pinned', 'Pinned / Active'],
              ['1', 'Tier 1'],
              ['2', 'Tier 2'],
              ['3', 'Tier 3'],
              ['4', 'Tier 4 / National'],
            ].map(([val, label]) => (
              <button key={val} type="button" aria-pressed={tierFilter === val} onClick={() => setTierFilter(val!)}>
                {label}
              </button>
            ))}
          </div>

          <input
            className="filter"
            aria-label="Filter pursuits"
            placeholder="Filter companies or cities…"
            value={filter}
            onChange={e => setFilter(e.target.value)}
          />

          <div className="inline-form" style={{ marginBottom: 8 }}>
            <select aria-label="Authority filter" value={authorityFilter} onChange={e => setAuthorityFilter(e.target.value)}>
              <option value="all">All authority</option>
              <option value="local">Local HQ / authority</option>
              <option value="branch">Locked branch only</option>
            </select>
            <select aria-label="Industry filter" value={industryFilter} onChange={e => setIndustryFilter(e.target.value)}>
              <option value="">All industries</option>
              {industries.map(ind => (
                <option key={str(ind.id)} value={str(ind.id)}>
                  {str(ind.name)}
                </option>
              ))}
            </select>
            <select aria-label="Stage filter" value={stageFilter} onChange={e => setStageFilter(e.target.value)}>
              <option value="">All stages</option>
              <option value="target_identified">Target identified</option>
              <option value="access_path_selected">Access path selected</option>
              <option value="conversation_held">Conversation held</option>
              <option value="discovery_qualified">Discovery qualified</option>
              <option value="proposal_sent">Proposal sent</option>
              <option value="signed">Signed</option>
            </select>
            <select aria-label="Minimum coverage" value={minCoveragePct} onChange={e => setMinCoveragePct(e.target.value)}>
              <option value="0">Any coverage</option>
              <option value="40">≥ 40% coverage</option>
              <option value="70">≥ 70% coverage</option>
            </select>
          </div>

          {visible.length ? (
            <div className="register-list">
              {visible.map((p, n) => {
                const id = str(p.id, String(n));
                return (
                  <button className={`company-row ${id === selected ? 'selected' : ''}`} key={id} onClick={() => setSelected(id)}>
                    <div className="row-content">
                      <strong>{str(p.name)}</strong>
                      <p>
                        {[
                          [p.city, p.state].filter(Boolean).map(String).join(', ') || 'Location unverified',
                          p.geographic_tier != null ? `T${str(p.geographic_tier)}` : null,
                          p.primary_person_name ? str(p.primary_person_name) : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                    <ScoreBadge
                      score={p.score_0_to_100 ?? p.handshake_score}
                      coverage={p.coverage_0_to_1 ?? p.coverage}
                      isOverride={p.is_manual_override}
                      overrideReason={p.override_reason}
                    />
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="empty-state compact">
              <span className="empty-symbol">◎</span>
              <h3>No pursuits match.</h3>
              <p>Log a lead in the command bar, adjust filters, or run a local buyer hunt to populate dossiers.</p>
            </div>
          )}
        </section>

        {selected && <PursuitDossier id={selected} onEvidence={onEvidence} onChallenge={onChallenge} onClose={() => setSelected('')} />}
      </div>
    </>
  );
}
