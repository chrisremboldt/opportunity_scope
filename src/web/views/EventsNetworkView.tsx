import { FormEvent, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, post, Row, rows, str } from '../client';

export default function EventsNetworkView({
  data,
  onScout,
  onPursuit,
}: {
  data: Row;
  onScout: () => void;
  onPursuit: (companyId: string) => void;
}) {
  const client = useQueryClient();
  const events = rows(data.events);
  const orgs = rows(data.organizations ?? data.orgs);
  const people = rows(data.people);
  const relationships = rows(data.relationships);

  const [contactName, setContactName] = useState('');
  const [contactRole, setContactRole] = useState('');
  const [contactNotes, setContactNotes] = useState('');
  const [debriefEventId, setDebriefEventId] = useState('');
  const [debriefNotes, setDebriefNotes] = useState('');
  const [metName, setMetName] = useState('');
  const [metRole, setMetRole] = useState('');
  const [metCompany, setMetCompany] = useState('');
  const [metPain, setMetPain] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  const refresh = () => {
    void client.invalidateQueries();
  };

  const addPrivateContact = async (e: FormEvent) => {
    e.preventDefault();
    const created = (await post('/people', {
      full_name: contactName,
      role_title: contactRole || null,
      is_private_contact: 1,
      private_notes: contactNotes || null,
    })) as { id: string };
    await post('/relationships', {
      from_person_id: 'operator',
      to_person_id: created.id,
      relationship_strength: 'direct_warm',
      path_status: 'met_directly',
      context_notes: contactNotes || 'Personal network contact',
      is_private: 1,
    });
    setContactName('');
    setContactRole('');
    setContactNotes('');
    setStatusMessage('Added private contact to your network.');
    refresh();
  };

  const updateAttendance = async (eventId: string, attendance_status: string) => {
    await api(`/events/${encodeURIComponent(eventId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ attendance_status }),
    });
    refresh();
  };

  const submitDebrief = async (e: FormEvent, eventId: string) => {
    e.preventDefault();
    await post(`/events/${encodeURIComponent(eventId)}/debrief`, {
      debrief_notes: debriefNotes,
      attendance_status: 'attended',
      ...(metName.trim()
        ? {
            people_met: [
              {
                full_name: metName.trim(),
                role_title: metRole.trim() || null,
                company_name: metCompany.trim() || null,
                confirmed_pain: metPain.trim() || null,
              },
            ],
          }
        : {}),
    });
    setDebriefEventId('');
    setDebriefNotes('');
    setMetName('');
    setMetRole('');
    setMetCompany('');
    setMetPain('');
    setStatusMessage('Event debrief saved and linked to pursuits.');
    refresh();
  };

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">LOCAL ROOMS & RELATIONSHIPS</p>
          <h1>
            Events & network<span className="heading-dot">.</span>
          </h1>
          <p>Prioritize high-buyer-density associations over vendor mixers and map warm connectors into target pursuits.</p>
        </div>
        <button className="primary" onClick={onScout}>
          Scout local events ↗
        </button>
      </div>

      {statusMessage && (
        <div className="notice" role="status">
          <span>{statusMessage}</span>
          <button onClick={() => setStatusMessage('')} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}

      <div className="network-grid">
        <section className="panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">VERIFIED UPCOMING CALENDAR</p>
              <h2>Upcoming events</h2>
            </div>
            <span className="count">{events.length}</span>
          </div>
          {events.length ? (
            <div className="register-list">
              {events.map((e, n) => {
                const eid = str(e.id, String(n));
                return (
                  <div className="opp-card" key={eid}>
                    <div className="opp-head">
                      <strong>{str(e.title)}</strong>
                      <div className="opp-controls">
                        <select
                          aria-label={`Attendance for ${str(e.title)}`}
                          value={str(e.attendance_status, 'suggested')}
                          onChange={ev => void updateAttendance(eid, ev.target.value)}
                        >
                          <option value="suggested">Suggested</option>
                          <option value="planned">Planned</option>
                          <option value="attended">Attended</option>
                          <option value="skipped">Skipped</option>
                        </select>
                        {!!e.source_url && (
                          <a href={str(e.source_url)} target="_blank" rel="noreferrer" className="mono">
                            Details ↗
                          </a>
                        )}
                      </div>
                    </div>
                    <p className="mono muted">
                      {str(e.local_date, 'Date unverified')} · {[e.city, e.state].filter(Boolean).map(String).join(', ')}
                      {e.org_name ? ` · ${str(e.org_name)}` : ''}
                      {e.cost_usd != null ? ` · $${str(e.cost_usd)}` : ''}
                    </p>
                    {!!e.expected_buyer_roles && <p>Expected buyers: {str(e.expected_buyer_roles)}</p>}
                    {!!e.prep_brief_md && (
                      <details>
                        <summary>Event prep brief</summary>
                        <p style={{ marginTop: 6, whiteSpace: 'pre-wrap' }}>{str(e.prep_brief_md)}</p>
                      </details>
                    )}
                    {!!e.debrief_notes && <p className="muted">Debrief: {str(e.debrief_notes)}</p>}
                    <div>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => setDebriefEventId(debriefEventId === eid ? '' : eid)}
                      >
                        {debriefEventId === eid ? 'Close debrief' : 'Log post-event debrief →'}
                      </button>
                    </div>
                    {debriefEventId === eid && (
                      <form onSubmit={ev => void submitDebrief(ev, eid)} style={{ display: 'grid', gap: 8, marginTop: 6 }}>
                        <textarea
                          required
                          rows={2}
                          placeholder="What happened in the room? Who should you follow up with?"
                          value={debriefNotes}
                          onChange={ev => setDebriefNotes(ev.target.value)}
                        />
                        <div className="inline-form">
                          <input placeholder="Person met (optional)" value={metName} onChange={ev => setMetName(ev.target.value)} />
                          <input placeholder="Role" value={metRole} onChange={ev => setMetRole(ev.target.value)} />
                          <input placeholder="Company" value={metCompany} onChange={ev => setMetCompany(ev.target.value)} />
                        </div>
                        <input
                          placeholder="Confirmed operational pain mentioned (optional — creates confirmed pursuit)"
                          value={metPain}
                          onChange={ev => setMetPain(ev.target.value)}
                        />
                        <button className="outline">Save debrief</button>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="empty-inline">No verified upcoming events yet. Click Scout local events to scan chambers and trade associations.</p>
          )}
        </section>

        <section className="panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">BUYER DENSITY REGISTER</p>
              <h2>Organizations</h2>
            </div>
            <span className="count">{orgs.length}</span>
          </div>
          {orgs.length ? (
            <div className="register-list">
              {orgs.map((o, n) => (
                <div className="list-row" key={str(o.id, String(n))}>
                  <div className="row-content">
                    <strong>{str(o.name)}</strong>
                    <p>
                      {[o.city, o.state].filter(Boolean).map(String).join(', ')} ·{' '}
                      <span className="mono">Buyer density {str(o.buyer_density_score, '—')}/5</span>
                      {o.vendor_noise_level && o.vendor_noise_level !== 'unknown' ? ` · ${str(o.vendor_noise_level)} vendor noise` : ''}
                    </p>
                    {!!o.why_join_or_attend && <small>{str(o.why_join_or_attend)}</small>}
                  </div>
                  {!!o.website && (
                    <a href={str(o.website)} target="_blank" rel="noreferrer" className="mono">
                      ↗
                    </a>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="empty-inline">No organizations recorded yet.</p>
          )}
        </section>

        <section className="panel" style={{ gridColumn: '1 / -1' }}>
          <div className="section-heading">
            <div>
              <p className="eyebrow">DECISION-MAKERS & PERSONAL CONTACTS</p>
              <h2>People & warm paths</h2>
            </div>
            <span className="count">{people.length}</span>
          </div>

          <details style={{ marginTop: 10 }}>
            <summary style={{ cursor: 'pointer', color: 'var(--plan)', fontWeight: 600, fontSize: 12 }}>
              + Add a personal contact / connector in your network
            </summary>
            <form onSubmit={e => void addPrivateContact(e)} className="inline-form" style={{ marginTop: 8 }}>
              <input required placeholder="Full name" value={contactName} onChange={e => setContactName(e.target.value)} />
              <input placeholder="Role / how you know them" value={contactRole} onChange={e => setContactRole(e.target.value)} />
              <input placeholder="Private context notes" value={contactNotes} onChange={e => setContactNotes(e.target.value)} />
              <button className="outline">Add private contact</button>
            </form>
          </details>

          {people.length ? (
            <div className="register-list">
              {people.map((p, n) => {
                const pid = str(p.id, String(n));
                const linkedEdges = relationships.filter(r => r.to_person_id === pid || r.from_person_id === pid);
                return (
                  <div className="list-row" key={pid}>
                    <div className="row-content">
                      <strong>{str(p.full_name)}</strong>
                      <p>{str(p.role_title)}</p>
                      {!!p.company_name && (
                        <small>
                          {p.company_id ? (
                            <button type="button" className="text-button" onClick={() => onPursuit(str(p.company_id))}>
                              {str(p.company_name)} ↗
                            </button>
                          ) : (
                            str(p.company_name)
                          )}
                        </small>
                      )}
                      {linkedEdges.length > 0 && (
                        <small className="mono">
                          Paths: {linkedEdges.map(r => `${str(r.relationship_strength).replaceAll('_', ' ')} (${str(r.path_status).replaceAll('_', ' ')})`).join(', ')}
                        </small>
                      )}
                    </div>
                    <div className="opp-controls">
                      {Number(p.is_private_contact) === 1 && <span className="badge badge--observed">Private</span>}
                      {!!p.purchasing_authority && p.purchasing_authority !== 'unknown' && (
                        <span className="badge badge--planned">{str(p.purchasing_authority)} authority</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="empty-inline">People you meet or discover will appear here.</p>
          )}
        </section>
      </div>
    </>
  );
}
