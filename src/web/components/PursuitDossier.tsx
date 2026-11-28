import { FormEvent, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, obj, post, rows, str, money } from '../client';
import ScoreBadge from './ScoreBadge';

const stages = [
  'target_identified',
  'access_path_selected',
  'conversation_held',
  'discovery_qualified',
  'proposal_sent',
  'signed',
  'delivered',
  'paused',
  'rejected',
] as const;

const finKinds = [
  ['proposal_sent', 'Proposal sent'],
  ['contract_signed', 'Contract signed'],
  ['invoice_sent', 'Invoice sent'],
  ['cash_collected', 'Cash collected'],
  ['delivery_expense', 'Delivery expense'],
  ['bd_travel_expense', 'BD / travel expense'],
] as const;

function parseStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : [];
  } catch {
    return [];
  }
}

export default function PursuitDossier({
  id,
  onEvidence,
  onChallenge,
  onClose,
}: {
  id: string;
  onEvidence: (type: string, id: string) => void;
  onChallenge?: (companyId: string, companyName: string) => void;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [note, setNote] = useState('');
  const [person, setPerson] = useState('');
  const [role, setRole] = useState('');
  const [meeting, setMeeting] = useState('');
  const [confirmedPain, setConfirmedPain] = useState('');
  const [fromPersonId, setFromPersonId] = useState('operator');
  const [contactId, setContactId] = useState('');
  const [relationship, setRelationship] = useState('direct_warm');
  const [pathStatus, setPathStatus] = useState('possible');
  const [pathNotes, setPathNotes] = useState('');
  const [oppTitle, setOppTitle] = useState('');
  const [oppProblem, setOppProblem] = useState('');
  const [oppOfferingId, setOppOfferingId] = useState('');
  const [oppDealUsd, setOppDealUsd] = useState('');
  const [oppNextAction, setOppNextAction] = useState('');
  const [oppDueDate, setOppDueDate] = useState('');
  const [finType, setFinType] = useState('proposal_sent');
  const [finAmount, setFinAmount] = useState('');
  const [finNotes, setFinNotes] = useState('');
  const [overrideScore, setOverrideScore] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [errorText, setErrorText] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['dossier', id],
    queryFn: () => api(`/pursuits/${encodeURIComponent(id)}/dossier`),
  });

  const dossier = obj(data);
  const company = obj(dossier.company);
  const latestAssessment = rows(dossier.assessments)[0] ?? {};
  const growthSignals = parseStringArray(company.growth_signals_json ?? company.growth_signals);
  const primaryReasons = parseStringArray(latestAssessment.primary_reasons_json);
  const counterEvidence = parseStringArray(latestAssessment.counter_evidence_json);
  const verifyNext = str(latestAssessment.what_to_verify_next);
  const peopleList = rows(dossier.people);
  const allNetworkPeople = rows(dossier.all_network_people);
  const offeringsList = rows(dossier.offerings);
  const oppList = rows(dossier.opportunities);
  const meetingList = rows(dossier.meetings);
  const eventList = rows(dossier.events);
  const finList = rows(dossier.financial_events);
  const isCaution = company.facility_role === 'branch_no_authority' || company.local_purchasing_authority === 'unlikely';

  const refresh = () => {
    void client.invalidateQueries();
  };

  const update = async (body: unknown) => {
    try {
      await api(`/pursuits/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) });
      setErrorText('');
      refresh();
      return true;
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : 'Could not save pursuit');
      return false;
    }
  };

  const updateOpportunity = async (oppId: string, patch: Record<string, unknown>) => {
    try {
      if (patch.stage === 'rejected') {
        const reason = window.prompt('Reason for rejecting this opportunity (saved to negative memory):');
        if (reason === null) return;
        if (reason.trim()) patch = { ...patch, rejection_reason: reason.trim() };
      }
      await api(`/opportunities/${encodeURIComponent(oppId)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      refresh();
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : 'Could not update opportunity');
    }
  };

  const addOpportunity = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await post('/opportunities', {
        company_id: id,
        title: oppTitle,
        problem_statement: oppProblem || null,
        offering_id: oppOfferingId || null,
        expected_deal_usd: oppDealUsd ? Number(oppDealUsd) : null,
        next_action: oppNextAction || null,
        next_action_due_at: oppDueDate ? new Date(`${oppDueDate}T12:00:00Z`).toISOString() : null,
        validation_level: 'hypothesis',
        stage: 'target_identified',
      });
      setOppTitle('');
      setOppProblem('');
      setOppOfferingId('');
      setOppDealUsd('');
      setOppNextAction('');
      setOppDueDate('');
      setErrorText('');
      refresh();
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : 'Could not add opportunity');
    }
  };

  const addPerson = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await post('/people', { full_name: person, role_title: role || null, company_id: id, is_private_contact: 1 });
      setPerson('');
      setRole('');
      refresh();
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : 'Could not add person');
    }
  };

  const addPath = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await post('/relationships', {
        from_person_id: fromPersonId || 'operator',
        to_person_id: contactId,
        relationship_strength: relationship,
        path_status: pathStatus,
        context_notes: pathNotes || null,
        is_private: 1,
      });
      setContactId('');
      setPathNotes('');
      setErrorText('');
      refresh();
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : 'Could not save introduction path');
    }
  };

  const addMeeting = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await post('/meetings', {
        company_id: id,
        raw_notes: meeting,
        ...(confirmedPain.trim() ? { confirmed_pains: [confirmedPain.trim()] } : {}),
        occurred_at: new Date().toISOString(),
      });
      setMeeting('');
      setConfirmedPain('');
      refresh();
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : 'Could not save conversation');
    }
  };

  const addFinancial = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await post('/financial-events', {
        company_id: id,
        event_type: finType,
        amount_usd: Number(finAmount),
        notes: finNotes || null,
        occurred_at: new Date().toISOString(),
      });
      setFinAmount('');
      setFinNotes('');
      refresh();
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : 'Could not record deal ledger activity');
    }
  };

  const saveScoreOverride = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await post('/assessments/override', {
        subject_type: 'company_handshake',
        subject_id: id,
        score_0_to_100: Number(overrideScore),
        override_reason: overrideReason,
      });
      setOverrideScore('');
      setOverrideReason('');
      refresh();
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : 'Could not override score');
    }
  };

  const clearScoreOverride = async () => {
    try {
      await api(`/assessments/override/company_handshake/${encodeURIComponent(id)}`, { method: 'DELETE' });
      refresh();
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : 'Could not clear override');
    }
  };

  return (
    <article className={`dossier ${isCaution ? 'is-caution' : ''}`}>
      <div className="dossier-top">
        <div>
          <p className="eyebrow">PURSUIT DOSSIER</p>
          <h2>{isLoading ? 'Loading…' : str(company.name, 'Company')}</h2>
          <div className="dossier-meta">
            <span>{[company.city, company.state].filter(Boolean).map(String).join(', ') || 'Location unverified'}</span>
            {company.geographic_tier != null && <span className="badge badge--planned mono">Tier {str(company.geographic_tier)}</span>}
            {company.estimated_drive_minutes != null && <span className="mono">{str(company.estimated_drive_minutes)}m drive</span>}
            {!!company.ownership_type && company.ownership_type !== 'unknown' && (
              <span className="badge">{str(company.ownership_type).replaceAll('_', ' ')}</span>
            )}
            {!!company.industry_name && <span className="badge">{str(company.industry_name)}</span>}
            {!!company.website && (
              <a href={str(company.website)} target="_blank" rel="noreferrer" className="mono">
                {str(company.normalized_domain || company.website)} ↗
              </a>
            )}
          </div>
        </div>
        <button className="icon-button" aria-label="Close dossier" onClick={onClose}>
          ×
        </button>
      </div>

      {error && <p className="error">Could not load this pursuit.</p>}
      {errorText && (
        <p className="error" role="alert">
          {errorText}
        </p>
      )}

      <div className="dossier-summary">
        <div>
          <span className="meta-label">HANDSHAKE SCORE</span>
          <ScoreBadge
            score={company.score_0_to_100 ?? company.handshake_score}
            coverage={company.coverage_0_to_1 ?? company.coverage}
            dimensions={latestAssessment.effective_dimensions_json ?? latestAssessment.dimensions_json}
            isOverride={company.is_manual_override ?? latestAssessment.is_manual_override}
            overrideReason={company.override_reason ?? latestAssessment.override_reason}
          />
        </div>
        <div>
          <span className="meta-label">BUYING AUTHORITY</span>
          <strong>
            {str(company.facility_role, 'Unknown').replaceAll('_', ' ')}
            {company.local_purchasing_authority && company.local_purchasing_authority !== 'unknown'
              ? ` (${str(company.local_purchasing_authority)})`
              : ''}
          </strong>
        </div>
        <div>
          <span className="meta-label">FINANCIAL HEALTH</span>
          <strong className="mono">{str(company.financial_health_signal, 'unverified')}</strong>
        </div>
        <div>
          <span className="meta-label">NEXT STEP</span>
          <strong>{str(company.next_action, 'Verify buyer & operational trigger')}</strong>
        </div>
      </div>

      <div className="inline-actions">
        <button className="outline" onClick={() => onEvidence('company', id)}>
          View evidence ↗
        </button>
        {onChallenge && (
          <button className="button--next button" onClick={() => onChallenge(id, str(company.name, 'this pursuit'))}>
            Challenge with Ask Scope ↗
          </button>
        )}
        <button className="outline" onClick={() => void update({ operator_status: company.operator_status === 'pinned' ? 'target' : 'pinned' })}>
          {company.operator_status === 'pinned' ? 'Pinned' : 'Pin pursuit'}
        </button>
        <button
          className="outline"
          onClick={() => void update({ operator_status: company.operator_status === 'active_pursuit' ? 'target' : 'active_pursuit' })}
        >
          {company.operator_status === 'active_pursuit' ? 'Active pursuit' : 'Mark active pursuit'}
        </button>
        <button
          className="outline"
          onClick={() => {
            const reason = window.prompt('Why are you dismissing this pursuit? (Feeds adaptive negative memory)');
            if (reason !== null && reason.trim()) void update({ operator_status: 'dismissed', dismissal_reason: reason });
          }}
        >
          Dismiss
        </button>
      </div>

      <details style={{ marginTop: 10 }}>
        <summary style={{ cursor: 'pointer', fontSize: 11.5, color: 'var(--muted)' }}>
          {Number(latestAssessment.is_manual_override) === 1
            ? `Manual score override active (${str(latestAssessment.override_reason)}) — adjust or clear`
            : 'Override Handshake score manually'}
        </summary>
        <form onSubmit={saveScoreOverride} className="inline-form" style={{ marginTop: 8 }}>
          <input
            type="number"
            min="0"
            max="100"
            required
            placeholder="Score (0-100)"
            value={overrideScore}
            onChange={e => setOverrideScore(e.target.value)}
          />
          <input
            required
            placeholder="Reason for manual score override"
            value={overrideReason}
            onChange={e => setOverrideReason(e.target.value)}
          />
          <button className="outline">Save override</button>
          {Number(latestAssessment.is_manual_override) === 1 && (
            <button type="button" className="text-button" onClick={() => void clearScoreOverride()}>
              Clear override
            </button>
          )}
        </form>
      </details>

      {!!company.why_now_summary && <p className="dossier-why">{str(company.why_now_summary)}</p>}

      {!!verifyNext && (
        <div className="verify-callout">
          <span className="meta-label">
            <span className="lane-mark lane-mark--decision" aria-hidden="true" />
            WHAT TO VERIFY NEXT
          </span>
          <p>{verifyNext}</p>
        </div>
      )}

      {(growthSignals.length > 0 || primaryReasons.length > 0 || counterEvidence.length > 0 || !!company.disconfirming_notes) && (
        <div className="dossier-two-col">
          <div className="signal-box">
            <span className="meta-label">
              <span className="lane-mark lane-mark--plan" aria-hidden="true" /> SUPPORTING SIGNALS & WHY NOW
            </span>
            <ul>
              {(growthSignals.length ? growthSignals : primaryReasons).map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          </div>
          <div className="signal-box signal-box--caution">
            <span className="meta-label" style={{ color: 'var(--amber)' }}>
              <span className="lane-mark lane-mark--attention" aria-hidden="true" /> COUNTER-EVIDENCE & CAUTION
            </span>
            <ul>
              {company.disconfirming_notes ? <li>{str(company.disconfirming_notes)}</li> : null}
              {counterEvidence.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {(company.employee_band != null || company.revenue_band != null || company.systems_or_ops_notes != null) && (
        <dl className="ledger-kv">
          <div>
            <dt>Scale & revenue</dt>
            <dd className="mono">
              Employees: {str(company.employee_band, 'unverified')} · Revenue: {str(company.revenue_band, 'unverified')}
            </dd>
          </div>
          {!!company.systems_or_ops_notes && (
            <div>
              <dt>Systems & ops</dt>
              <dd>{str(company.systems_or_ops_notes)}</dd>
            </div>
          )}
        </dl>
      )}

      <section className="dossier-section">
        <div className="section-heading">
          <h3>Private notes</h3>
          {Number(company.operator_locked) === 1 && <span className="badge badge--observed">Locked</span>}
        </div>
        <p className="empty-inline">{str(company.operator_notes, 'Add context you want to remember. AI runs never overwrite locked notes.')}</p>
        <form
          onSubmit={e => {
            e.preventDefault();
            const savedNote = note;
            void update({ operator_notes: savedNote }).then(saved => {
              if (saved) setNote(current => (current === savedNote ? '' : current));
            });
          }}
        >
          <textarea
            aria-label="Private pursuit notes"
            rows={2}
            value={note}
            onChange={e => setNote(e.target.value)}
            placeholder="Add or replace private notes"
          />
          <button className="outline" disabled={!note.trim()}>
            Save note
          </button>
        </form>
      </section>

      <section className="dossier-section">
        <div className="section-heading">
          <h3>Relationship paths</h3>
          <span className="count">{rows(dossier.relationships).length}</span>
        </div>
        {rows(dossier.relationships).length ? (
          rows(dossier.relationships).map((path, n) => {
            const contact = peopleList.find(p => p.id === path.to_person_id);
            const via = path.from_person_id && path.from_person_id !== 'operator' ? str(path.connector_person_name, 'Connector') : 'You (direct)';
            return (
              <div className="list-row" key={str(path.id, String(n))}>
                <div>
                  <strong>
                    {via} → {str(contact?.full_name ?? path.target_person_name, 'Contact')}
                  </strong>
                  <p>
                    {str(path.relationship_strength, 'Unknown relationship').replaceAll('_', ' ')} ·{' '}
                    {str(path.path_status, 'possible').replaceAll('_', ' ')}
                  </p>
                  {!!path.context_notes && <p>{str(path.context_notes)}</p>}
                </div>
                <span className="badge badge--observed">Private</span>
              </div>
            );
          })
        ) : (
          <p className="empty-inline">No introduction paths recorded yet.</p>
        )}
        <details>
          <summary>Add an introduction path</summary>
          <form onSubmit={addPath}>
            <label>
              Introducer / starting point
              <select value={fromPersonId} onChange={e => setFromPersonId(e.target.value)}>
                <option value="operator">Me (direct 1st-degree)</option>
                {allNetworkPeople
                  .filter(p => p.id !== contactId)
                  .map(p => (
                    <option key={str(p.id)} value={str(p.id)}>
                      Via {str(p.full_name)}
                      {p.company_name ? ` (${str(p.company_name)})` : ''}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Contact
              <select aria-label="Path contact" required value={contactId} onChange={e => setContactId(e.target.value)}>
                <option value="">Select a contact</option>
                {peopleList.map(p => (
                  <option key={str(p.id)} value={str(p.id)}>
                    {str(p.full_name)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Relationship
              <select value={relationship} onChange={e => setRelationship(e.target.value)}>
                <option value="direct_warm">Direct warm</option>
                <option value="acquaintance">Acquaintance</option>
                <option value="shared_group">Shared group</option>
                <option value="second_degree">Second degree</option>
              </select>
            </label>
            <label>
              Path status
              <select value={pathStatus} onChange={e => setPathStatus(e.target.value)}>
                <option value="possible">Possible</option>
                <option value="intro_planned">Introduction planned</option>
                <option value="intro_requested">Introduction requested</option>
                <option value="intro_made">Introduction made</option>
                <option value="met_directly">Met directly</option>
              </select>
            </label>
            <label>
              Path context
              <textarea rows={2} value={pathNotes} onChange={e => setPathNotes(e.target.value)} />
            </label>
            <button className="outline">Save path</button>
          </form>
        </details>
      </section>

      <section className="dossier-section">
        <div className="section-heading">
          <h3>People & access</h3>
          <span className="count">{peopleList.length}</span>
        </div>
        {peopleList.length ? (
          peopleList.map((item, n) => (
            <div className="list-row" key={str(item.id, String(n))}>
              <div>
                <strong>{str(item.full_name, 'Contact')}</strong>
                <p>
                  {[item.role_title, item.purchasing_authority && item.purchasing_authority !== 'unknown' ? `${item.purchasing_authority} authority` : null]
                    .filter(Boolean)
                    .map(String)
                    .join(' · ')}
                </p>
              </div>
              <div className="opp-controls">
                {Number(item.is_private_contact) === 1 && <span className="badge badge--observed">Private</span>}
                {!!item.public_profile_url && (
                  <a href={str(item.public_profile_url)} target="_blank" rel="noreferrer" className="mono">
                    Source ↗
                  </a>
                )}
              </div>
            </div>
          ))
        ) : (
          <p className="empty-inline">No people identified yet.</p>
        )}
        <details>
          <summary>Add a person</summary>
          <form onSubmit={addPerson} className="inline-form">
            <input aria-label="Person name" required placeholder="Name" value={person} onChange={e => setPerson(e.target.value)} />
            <input aria-label="Person role" placeholder="Role" value={role} onChange={e => setRole(e.target.value)} />
            <button className="outline">Add person</button>
          </form>
        </details>
      </section>

      <section className="dossier-section">
        <div className="section-heading">
          <h3>Opportunities & commercial offer</h3>
          <span className="count">{oppList.length}</span>
        </div>
        {oppList.length ? (
          oppList.map((opp, n) => {
            const validation = str(opp.validation_level, 'hypothesis');
            const confirmed = ['customer_confirmed', 'budget_confirmed', 'paid_contract'].includes(validation);
            const matchedOffering = offeringsList.find(o => o.id === opp.offering_id);
            return (
              <div className="opp-card" key={str(opp.id, String(n))}>
                <div className="opp-head">
                  <strong>{str(opp.title)}</strong>
                  <div className="opp-controls">
                    <span className={`badge ${confirmed ? 'badge--pass' : 'badge--advisory'}`}>{validation.replaceAll('_', ' ')}</span>
                    <select
                      aria-label={`Stage for ${str(opp.title)}`}
                      value={str(opp.stage, 'target_identified')}
                      onChange={e => void updateOpportunity(str(opp.id), { stage: e.target.value })}
                    >
                      {stages.map(s => (
                        <option key={s} value={s}>
                          {s.replaceAll('_', ' ')}
                        </option>
                      ))}
                    </select>
                    {opp.expected_deal_usd != null && <span className="mono">{money(opp.expected_deal_usd)}</span>}
                  </div>
                </div>
                {!!matchedOffering && (
                  <p className="mono muted">
                    Mapped offer: {str(matchedOffering.name)} ({money(matchedOffering.typical_price_min_usd)}–{money(matchedOffering.typical_price_max_usd)})
                  </p>
                )}
                {!!opp.problem_statement && <p className="muted">{str(opp.problem_statement)}</p>}
                {!!opp.credible_angle_for_operator && (
                  <p>
                    <strong>Operator fit:</strong> {str(opp.credible_angle_for_operator)}
                  </p>
                )}
                {!!opp.best_access_route && (
                  <p>
                    <strong>Access route:</strong> {str(opp.best_access_route)}
                  </p>
                )}
                {!!opp.next_action && (
                  <p>
                    <strong>Next action:</strong> {str(opp.next_action)}
                    {opp.next_action_due_at ? ` (due ${str(opp.next_action_due_at).slice(0, 10)})` : ''}
                  </p>
                )}
              </div>
            );
          })
        ) : (
          <p className="empty-inline">No opportunities recorded yet.</p>
        )}
        <details>
          <summary>Add an opportunity / offer angle</summary>
          <form onSubmit={addOpportunity}>
            <label>
              Opportunity title
              <input required value={oppTitle} onChange={e => setOppTitle(e.target.value)} placeholder="e.g. Post-acquisition dispatch & reporting sprint" />
            </label>
            <label>
              Mapped offering
              <select value={oppOfferingId} onChange={e => setOppOfferingId(e.target.value)}>
                <option value="">Select offering (optional)</option>
                {offeringsList.map(o => (
                  <option key={str(o.id)} value={str(o.id)}>
                    {str(o.name)} ({money(o.typical_price_min_usd)}–{money(o.typical_price_max_usd)})
                  </option>
                ))}
              </select>
            </label>
            <label>
              Problem hypothesis or confirmed pain
              <textarea rows={2} value={oppProblem} onChange={e => setOppProblem(e.target.value)} />
            </label>
            <div className="inline-form">
              <input type="number" min="0" placeholder="Expected deal USD" value={oppDealUsd} onChange={e => setOppDealUsd(e.target.value)} />
              <input placeholder="Next concrete action" value={oppNextAction} onChange={e => setOppNextAction(e.target.value)} />
              <input type="date" aria-label="Next action due date" value={oppDueDate} onChange={e => setOppDueDate(e.target.value)} />
            </div>
            <button className="outline">Save opportunity</button>
          </form>
        </details>
      </section>

      <section className="dossier-section">
        <div className="section-heading">
          <h3>Conversations</h3>
          <span className="count">{meetingList.length}</span>
        </div>
        {meetingList.length ? (
          meetingList.map((item, n) => (
            <div className="list-row" key={str(item.id, String(n))}>
              <div>
                <strong>{str(item.occurred_at).slice(0, 10) || 'Conversation'}</strong>
                <p>{str(item.raw_notes)}</p>
              </div>
            </div>
          ))
        ) : (
          <p className="empty-inline">No meetings recorded yet.</p>
        )}
        <details>
          <summary>Log a conversation</summary>
          <form onSubmit={addMeeting}>
            <textarea
              aria-label="Conversation notes"
              rows={3}
              required
              placeholder="What did you learn?"
              value={meeting}
              onChange={e => setMeeting(e.target.value)}
            />
            <input
              placeholder="Customer-confirmed pain quote (optional — upgrades validation)"
              value={confirmedPain}
              onChange={e => setConfirmedPain(e.target.value)}
            />
            <button className="outline">Save conversation</button>
          </form>
        </details>
      </section>

      <section className="dossier-section">
        <div className="section-heading">
          <h3>Deal & expense ledger</h3>
          <span className="count">{finList.length}</span>
        </div>
        {finList.length ? (
          finList.map((entry, n) => (
            <div className="list-row" key={str(entry.id, String(n))}>
              <div>
                <strong>{str(entry.event_type).replaceAll('_', ' ')}</strong>
                <p>{[str(entry.occurred_at).slice(0, 10), str(entry.notes)].filter(Boolean).join(' · ')}</p>
              </div>
              <strong className="mono" style={{ color: entry.event_type === 'cash_collected' ? 'var(--pass)' : undefined }}>
                {money(entry.amount_usd)}
              </strong>
            </div>
          ))
        ) : (
          <p className="empty-inline">No proposals, invoices, collected cash, or BD expenses logged on this pursuit yet.</p>
        )}
        <details>
          <summary>Record proposal, invoice, payment, or expense</summary>
          <form onSubmit={addFinancial} className="inline-form">
            <select value={finType} onChange={e => setFinType(e.target.value)}>
              {finKinds.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <input type="number" min="0" step="0.01" required placeholder="Amount USD" value={finAmount} onChange={e => setFinAmount(e.target.value)} />
            <input placeholder="Notes (optional)" value={finNotes} onChange={e => setFinNotes(e.target.value)} />
            <button className="outline">Record</button>
          </form>
        </details>
      </section>

      <section className="dossier-section">
        <div className="section-heading">
          <h3>Events & paths</h3>
          <span className="count">{eventList.length}</span>
        </div>
        {eventList.length ? (
          eventList.map((item, n) => (
            <div className="list-row" key={str(item.id, String(n))}>
              <div>
                <strong>{str(item.title)}</strong>
                <p>
                  {str(item.local_date, 'Date unverified')} · {[item.city, item.state].filter(Boolean).map(String).join(', ')}
                </p>
              </div>
              {!!item.source_url && (
                <a href={str(item.source_url)} target="_blank" rel="noreferrer" className="mono">
                  Event ↗
                </a>
              )}
            </div>
          ))
        ) : (
          <p className="empty-inline">No related upcoming events yet.</p>
        )}
      </section>
    </article>
  );
}
