import { Hono } from 'hono';
import type { Database } from 'bun:sqlite';
import { recomputeAssessments } from '../shared/scoring';
import { createRunner } from '../codex/runner';
import { buildRouteContext } from './routes/context';
import { registerBriefingRoutes } from './routes/briefing';
import { registerIndustryRoutes } from './routes/industries';
import { registerPursuitRoutes } from './routes/pursuits';
import { registerEventsNetworkRoutes } from './routes/eventsNetwork';
import { registerLedgerRoutes } from './routes/ledger';
import { registerOmnibarRoutes } from './routes/omnibar';
import { registerWorkspaceRoutes } from './routes/workspace';
import { registerRunRoutes } from './routes/runs';

export function createApp(db: Database, workspaceDir: string) {
  const app = new Hono();
  const runner = createRunner(db, workspaceDir);
  const ctx = buildRouteContext(db, workspaceDir, runner);

  let nextAssessmentRefresh = 0;
  app.use('/api/*', async (c, next) => {
    const host = new URL(c.req.url).hostname;
    if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) return c.json({ error: 'Host is not permitted' }, 403);
    const origin = c.req.header('Origin');
    if (origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return c.json({ error: 'Origin is not permitted' }, 403);
    if (c.req.method === 'GET' && Date.now() >= nextAssessmentRefresh) {
      db.transaction(() => recomputeAssessments(db))();
      nextAssessmentRefresh = Date.now() + 60 * 60 * 1000;
    }
    await next();
  });

  app.onError((error, c) => c.json({ error: error.message }, 400));

  registerWorkspaceRoutes(app, ctx);
  registerBriefingRoutes(app, ctx);
  registerIndustryRoutes(app, ctx);
  registerPursuitRoutes(app, ctx);
  registerEventsNetworkRoutes(app, ctx);
  registerLedgerRoutes(app, ctx);
  registerOmnibarRoutes(app, ctx);
  registerRunRoutes(app, ctx);

  return app;
}
