import type { Database } from 'bun:sqlite';
import { upsertRecord } from '../db/upsert';
import type { FieldNote } from './playbooks';

const straightQuotes = (text: string) => text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');

export function firsthandQuote(raw: string, quote: string | null | undefined): string | null {
  const text = quote?.trim();
  if (!text) return null;
  const offset = straightQuotes(raw).indexOf(straightQuotes(text));
  return offset < 0 ? null : raw.slice(offset, offset + text.length);
}

export function mentions(text: string, name: string): boolean {
  const escaped = straightQuotes(name.trim()).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return Boolean(escaped) && new RegExp('(?:^|[^\\p{L}\\p{N}])' + escaped + '(?:$|[^\\p{L}\\p{N}])', 'iu').test(straightQuotes(text));
}

const directContact = /\b(?:met|ran into|spoke (?:to|with)|talked (?:to|with)|called|got a call from|(?:had|grabbed) (?:lunch|dinner|coffee) with|(?:had|took) a (?:call|meeting) with)\b/i;
const speculative = /\b(?:never|did not|didn't|haven't|not yet|will|could|might|maybe|planning to|plan to|going to)\b/i;

function approvedAmount(raw: string, approved: FieldNote['approved_budget']): number | null {
  if (!approved) return null;
  const quote = firsthandQuote(raw, approved.quote);
  if (!quote || !/\b(?:approv(?:ed|al)|authoriz(?:ed|ation)|agreed to|committed|signed|green[- ]lit|gave the go-ahead)\b/i.test(quote)) return null;
  if (/\b(?:no|not|never|didn't|pending|if|might|could|maybe|would|will|need|needs|asked for|requested)\b/i.test(straightQuotes(quote))) return null;
  const amounts = [...quote.matchAll(/(?:US)?\$\s*([\d,]+(?:\.\d+)?)\s*([km])?\b|\bUSD\s*([\d,]+(?:\.\d+)?)\s*([km])?\b/gi)];
  return amounts.some(([, symbol, symbolSuffix, code, codeSuffix]) => {
    const value = Number((symbol ?? code)?.replaceAll(',', ''));
    const suffix = (symbolSuffix ?? codeSuffix)?.toLowerCase();
    return value * (suffix === 'k' ? 1_000 : suffix === 'm' ? 1_000_000 : 1) === approved.amount_usd;
  }) ? approved.amount_usd : null;
}

const roleKey = (role: string) => role.toLowerCase().replace(/\bchief executive officer\b/g, 'ceo').replace(/\bchief operating officer\b/g, 'coo').replace(/\bchief financial officer\b/g, 'cfo');
export const mentionsRole = (text: string, role: string) => mentions(roleKey(text), roleKey(role));

export function enrichFieldNote(
  db: Database,
  runId: string,
  raw: string,
  note: FieldNote | null,
  resolveCompany: (name: string | null) => string | null,
  assertedCompanies: ReadonlySet<string>,
): number {
  const companyQuote = firsthandQuote(raw, note?.company_quote);
  const namedCompany = note?.company_name && companyQuote && mentions(companyQuote, note.company_name) ? resolveCompany(note.company_name) : null;
  let companyId = namedCompany ?? (assertedCompanies.size === 1 ? [...assertedCompanies][0]! : null);
  const contactQuote = firsthandQuote(raw, note?.direct_contact_quote);
  let personId: string | null = null;
  const verb = contactQuote?.match(directContact);
  if (note?.contact_name && contactQuote && verb && !speculative.test(straightQuotes(contactQuote.slice(0, verb.index)))) {
    const candidates = db.query(
      'SELECT id, company_id, role_title, verified_at, is_private_contact FROM people WHERE lower(full_name)=lower(?) AND (? IS NULL OR company_id=?) LIMIT 2',
    ).all(note.contact_name, companyId, companyId) as { id: string; company_id: string | null; role_title: string | null; verified_at: string | null; is_private_contact: number }[];
    const person = candidates.length === 1 ? candidates[0] : undefined;
    const named = mentions(contactQuote, note.contact_name);
    const roleConfirmed = companyId && note.contact_role && person?.role_title
      && (person.verified_at || person.is_private_contact)
      && mentions(contactQuote, note.contact_role)
      && mentionsRole(person.role_title, note.contact_role);
    if (person && (named || roleConfirmed)) {
      personId = person.id;
      companyId ??= person.company_id;
    }
  }

  const painQuotes = [...new Set((note?.confirmed_pain_quotes ?? []).flatMap(text => firsthandQuote(raw, text) ?? []))];
  const budgetAuthority = firsthandQuote(raw, note?.budget_authority_quote);
  const budget = approvedAmount(raw, note?.approved_budget ?? null);
  const followUp = firsthandQuote(raw, note?.follow_up?.action_quote);
  const dueDate = followUp && firsthandQuote(raw, note?.follow_up?.due_date_quote) ? note?.follow_up?.due_date : null;

  const opportunity = companyId && note?.opportunity_title ? db.query(
    'SELECT id FROM opportunities WHERE company_id=? AND lower(title)=lower(?) LIMIT 2',
  ).all(companyId, note.opportunity_title) as { id: string }[] : [];
  const opp = opportunity.length === 1 ? opportunity[0] : undefined;

  if (personId) {
    const existing = db.query("SELECT id FROM relationships WHERE from_person_id='operator' AND to_person_id=? AND path_status='met_directly' LIMIT 1").get(personId);
    if (!existing) upsertRecord(db, 'relationships', {
      from_person_id: 'operator',
      to_person_id: personId,
      relationship_strength: 'acquaintance',
      path_status: 'met_directly',
      is_private: 1,
      run_id: runId,
    }, 'operator');
  }

  if (companyId || personId || followUp) {
    upsertRecord(db, 'meetings', {
      id: runId,
      company_id: companyId,
      person_id: personId,
      opportunity_id: opp?.id,
      meeting_type: note?.meeting_type,
      confirmed_pains: companyId && painQuotes.length ? painQuotes : null,
      budget_authority_learned: companyId ? budgetAuthority : null,
      approved_budget_usd: companyId ? budget : null,
      follow_up_action: followUp,
      follow_up_due_at: dueDate,
    }, 'operator');
    return 1;
  }
  return 0;
}
