import type { Hono } from 'hono';
import { upsertRecord } from '../../db/upsert';
import { recomputeAssessments } from '../../shared/scoring';
import { eventDebriefSchema, parseOperatorMutation } from '../../shared/schemas';
import { reconcilePack } from '../../workspace/packReconcile';
import type { RouteContext } from './context';

export function registerEventsNetworkRoutes(app: Hono, ctx: RouteContext) {
  const { db, workspaceDir, all, one, sync, requireRow, body, save, withEventDates } = ctx;

  app.get('/api/events-network', c => {
    const includePast = c.req.query('include_past') === '1' || c.req.query('include_past') === 'true';
    const events = includePast
      ? all('SELECT e.*, o.name AS org_name FROM events e LEFT JOIN networking_orgs o ON o.id=e.org_id ORDER BY e.start_at DESC')
      : all('SELECT e.*, o.name AS org_name FROM events e LEFT JOIN networking_orgs o ON o.id=e.org_id WHERE e.start_at>=? ORDER BY e.start_at', new Date().toISOString());
    return c.json({
      events: withEventDates(events),
      organizations: all('SELECT * FROM networking_orgs ORDER BY COALESCE(buyer_density_score,0) DESC, name'),
      people: all('SELECT p.*, c.name AS company_name FROM people p LEFT JOIN companies c ON c.id=p.company_id ORDER BY p.is_private_contact DESC, p.full_name'),
      relationships: all(
        `SELECT r.*, tp.full_name AS to_person_name, fp.full_name AS from_person_name, tp.company_id
         FROM relationships r
         LEFT JOIN people tp ON tp.id=r.to_person_id
         LEFT JOIN people fp ON fp.id=r.from_person_id`,
      ),
    });
  });

  app.post('/api/people', async c => c.json({ id: save('people', parseOperatorMutation('people', await body(c))) }, 201));
  app.patch('/api/people/:id', async c => {
    requireRow('people', c.req.param('id'));
    return c.json({ id: save('people', { ...parseOperatorMutation('people', await body(c), { partial: true }), id: c.req.param('id') }) });
  });

  app.post('/api/relationships', async c => c.json({ id: save('relationships', parseOperatorMutation('relationships', await body(c))) }, 201));

  app.post('/api/events', async c => c.json({ id: save('events', parseOperatorMutation('events', await body(c))) }, 201));
  app.patch('/api/events/:id', async c => {
    requireRow('events', c.req.param('id'));
    return c.json({ id: save('events', { ...parseOperatorMutation('events', await body(c), { partial: true }), id: c.req.param('id') }) });
  });

  app.post('/api/events/:id/debrief', async c => {
    const eventId = c.req.param('id');
    requireRow('events', eventId);
    const data = eventDebriefSchema.parse(await body(c));
    const eventRow = one('SELECT city, state FROM events WHERE id=?', eventId);
    reconcilePack(db, workspaceDir);
    const createdPeople: string[] = [];

    db.transaction(() => {
      upsertRecord(
        db,
        'events',
        {
          id: eventId,
          attendance_status: data.attendance_status ?? 'attended',
          debrief_notes: data.debrief_notes,
        },
        'operator',
      );

      for (const contact of data.people_met ?? []) {
        let companyId: string | null = null;
        if (contact.company_name?.trim()) {
          const existingCompany = one('SELECT id FROM companies WHERE lower(name)=lower(?) LIMIT 1', contact.company_name.trim());
          companyId =
            (existingCompany?.id as string | undefined) ??
            upsertRecord(
              db,
              'companies',
              {
                name: contact.company_name.trim(),
                city: eventRow?.city ?? null,
                state: eventRow?.state ?? null,
              },
              'operator',
            );
        }
        const personId = upsertRecord(
          db,
          'people',
          {
            full_name: contact.full_name,
            role_title: contact.role_title ?? null,
            company_id: companyId,
            is_private_contact: 1,
            private_notes: data.debrief_notes,
          },
          'operator',
        );
        createdPeople.push(personId);

        upsertRecord(
          db,
          'relationships',
          {
            from_person_id: 'operator',
            to_person_id: personId,
            relationship_strength: 'acquaintance',
            path_status: 'met_directly',
            context_notes: `Met at event: ${data.debrief_notes}`,
            is_private: 1,
          },
          'operator',
        );

        let oppId: string | null = null;
        if (contact.confirmed_pain?.trim() && companyId) {
          oppId = upsertRecord(
            db,
            'opportunities',
            {
              title: contact.confirmed_pain.trim().slice(0, 90),
              company_id: companyId,
              primary_person_id: personId,
              problem_statement: contact.confirmed_pain.trim(),
              validation_level: 'customer_confirmed',
              stage: 'conversation_held',
            },
            'operator',
          );
        }

        upsertRecord(
          db,
          'meetings',
          {
            company_id: companyId,
            person_id: personId,
            opportunity_id: oppId,
            event_id: eventId,
            meeting_type: 'event_chat',
            occurred_at: new Date().toISOString(),
            raw_notes: data.debrief_notes,
            ...(contact.confirmed_pain?.trim() ? { confirmed_pains: [contact.confirmed_pain.trim()] } : {}),
          },
          'operator',
        );
      }
    })();

    recomputeAssessments(db);
    sync();
    return c.json({ event_id: eventId, people_created: createdPeople.length }, 201);
  });
}
