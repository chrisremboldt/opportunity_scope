import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, obj, post, rows, str, money } from '../client';
import Drawer from './Drawer';

const kinds = [
  ['proposal_sent', 'Proposal sent'],
  ['contract_signed', 'Contract signed'],
  ['invoice_sent', 'Invoice sent'],
  ['cash_collected', 'Cash collected'],
  ['delivery_expense', 'Delivery expense'],
  ['bd_travel_expense', 'Business development / travel expense'],
] as const;

export default function CashLedgerDrawer({ onClose }: { onClose: () => void }) {
  const client = useQueryClient();
  const { data } = useQuery({ queryKey: ['ledger'], queryFn: () => api('/ledger') });
  const pursuits = useQuery({ queryKey: ['pursuits'], queryFn: () => api('/pursuits') });
  const ledger = obj(data);
  const [kind, setKind] = useState<string>('cash_collected');
  const [amount, setAmount] = useState('');
  const [company, setCompany] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      await post('/financial-events', {
        event_type: kind,
        amount_usd: Number(amount),
        occurred_at: new Date(`${date}T12:00:00Z`).toISOString(),
        ...(company ? { company_id: company } : {}),
        notes: notes || null,
      });
      setAmount('');
      setNotes('');
      await client.invalidateQueries({ queryKey: ['ledger'] });
      setMessage('Activity saved.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save activity');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer title="Cash ledger" onClose={onClose}>
      <p className="drawer-intro">Proposals and invoices remain paper until cash is collected. BD budget stays strictly operator-controlled.</p>
      <div className="ledger-totals">
        <div>
          <span className="meta-label">CASH COLLECTED</span>
          <strong style={{ color: 'var(--pass)' }}>{money(ledger.cash_collected)}</strong>
        </div>
        <div>
          <span className="meta-label">SPENDABLE BD BUDGET</span>
          <strong>{money(ledger.spendable_bd_budget_usd)}</strong>
        </div>
        <div>
          <span className="meta-label">NET CONTRIBUTION</span>
          <strong>{money(ledger.net_collected_contribution_usd)}</strong>
        </div>
        <div>
          <span className="meta-label">DIRECT + BD EXPENSES</span>
          <strong>{money(Number(ledger.delivery_expense_usd ?? 0) + Number(ledger.bd_travel_expense_usd ?? 0))}</strong>
        </div>
      </div>
      <details>
        <summary>Record financial activity</summary>
        <form onSubmit={save}>
          <label>
            Activity type
            <select value={kind} onChange={e => setKind(e.target.value)}>
              {kinds.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Amount in USD
            <input type="number" min="0" step="0.01" required value={amount} onChange={e => setAmount(e.target.value)} />
          </label>
          <label>
            Date
            <input type="date" required value={date} onChange={e => setDate(e.target.value)} />
          </label>
          <label>
            Company (optional)
            <select value={company} onChange={e => setCompany(e.target.value)}>
              <option value="">No company</option>
              {rows(pursuits.data).map(item => (
                <option key={str(item.id)} value={str(item.id)}>
                  {str(item.name)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Notes (optional)
            <textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)} />
          </label>
          <button className="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save activity'}
          </button>
        </form>
      </details>
      {message && <p role="status">{message}</p>}
      <h3>Activity</h3>
      {rows(ledger.events).length ? (
        rows(ledger.events).map((entry, n) => (
          <div className="list-row" key={str(entry.id, String(n))}>
            <div>
              <strong>{str(entry.event_type).replaceAll('_', ' ')}</strong>
              <p>
                {[str(entry.occurred_at).slice(0, 10), str(entry.company_name), str(entry.notes)].filter(Boolean).join(' · ')}
              </p>
            </div>
            <strong className="mono">{money(entry.amount_usd)}</strong>
          </div>
        ))
      ) : (
        <p className="empty-inline">No financial activity recorded yet.</p>
      )}
    </Drawer>
  );
}
