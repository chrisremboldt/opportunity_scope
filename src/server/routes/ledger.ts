import type { Hono } from 'hono';
import { cashLedger } from '../../shared/scoring';
import { parseOperatorMutation } from '../../shared/schemas';
import type { RouteContext } from './context';

export function registerLedgerRoutes(app: Hono, ctx: RouteContext) {
  const { all, one, profile, requireRow, body, save } = ctx;

  app.post('/api/opportunities', async c => c.json({ id: save('opportunities', parseOperatorMutation('opportunities', await body(c))) }, 201));

  app.patch('/api/opportunities/:id', async c => {
    requireRow('opportunities', c.req.param('id'));
    return c.json({ id: save('opportunities', { ...parseOperatorMutation('opportunities', await body(c), { partial: true }), id: c.req.param('id') }) });
  });

  app.post('/api/meetings', async c => {
    const parsed = parseOperatorMutation('meetings', await body(c));
    const id = save('meetings', parsed);
    const pains = Array.isArray(parsed.confirmed_pains)
      ? parsed.confirmed_pains
      : typeof parsed.confirmed_pains_json === 'string'
        ? (JSON.parse(parsed.confirmed_pains_json) as unknown[])
        : [];
    const oppId =
      typeof parsed.opportunity_id === 'string' && parsed.opportunity_id
        ? parsed.opportunity_id
        : typeof parsed.company_id === 'string' && parsed.company_id
          ? (one("SELECT id FROM opportunities WHERE company_id=? AND stage NOT IN ('rejected','delivered') ORDER BY updated_at DESC LIMIT 1", parsed.company_id)?.id as string | undefined)
          : undefined;
    if (pains.length > 0 && oppId) {
      const opp = one('SELECT id, title, validation_level FROM opportunities WHERE id=?', oppId);
      if (opp && ['hypothesis', 'pattern_observed', null].includes((opp.validation_level as string | null) ?? null)) {
        save('opportunities', { id: oppId, title: opp.title, validation_level: 'customer_confirmed' });
      }
    }
    return c.json({ id }, 201);
  });

  app.post('/api/financial-events', async c => c.json({ id: save('financial_events', parseOperatorMutation('financial_events', await body(c))) }, 201));

  app.get('/api/ledger', c => {
    const events = all('SELECT f.*, c.name AS company_name FROM financial_events f LEFT JOIN companies c ON c.id=f.company_id ORDER BY f.occurred_at DESC');
    const typed = events.map(e => ({ event_type: String(e.event_type ?? ''), amount_usd: Number(e.amount_usd ?? 0) }));
    const budget = Number(profile().spendable_bd_budget_usd ?? 0);
    const summary = cashLedger(typed, budget);
    const sum = (type: string) => typed.filter(e => e.event_type === type).reduce((n, e) => n + e.amount_usd, 0);
    return c.json({
      cash_collected: summary.cash_collected_usd,
      spendable_bd_budget_usd: summary.spendable_bd_budget_usd,
      net_collected_contribution_usd: summary.net_collected_contribution_usd,
      delivery_expense_usd: summary.delivery_expense_usd,
      bd_travel_expense_usd: summary.bd_travel_expense_usd,
      proposed_usd: sum('proposal_sent'),
      contracted_usd: sum('contract_signed'),
      invoiced_usd: sum('invoice_sent'),
      events,
    });
  });
}
