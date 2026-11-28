import type { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { claudeHealth } from '../../codex/adapter';
import { copilotInputSchema, onboardingInputSchema, runInputSchema } from '../../shared/schemas';
import type { RouteContext } from './context';

export function registerRunRoutes(app: Hono, ctx: RouteContext) {
  const { runner, all, body } = ctx;

  app.get('/api/runs', c => c.json(all('SELECT * FROM agent_runs ORDER BY started_at DESC')));

  app.get('/api/runs/stream', c => {
    c.header('Cache-Control', 'no-cache, no-transform');
    c.header('X-Accel-Buffering', 'no');
    return streamSSE(c, async stream => {
      const unsubscribe = runner.subscribe(event => {
        void stream.writeSSE({ data: JSON.stringify(event) }).catch(() => unsubscribe());
      });
      stream.onAbort(unsubscribe);
      await stream.writeSSE({ data: JSON.stringify({ type: 'connected' }) }).catch(() => unsubscribe());
      while (!stream.aborted) {
        await stream.sleep(5000);
        if (stream.aborted) break;
        await stream.writeSSE({ event: 'ping', data: '{}' }).catch(() => unsubscribe());
      }
      unsubscribe();
    });
  });

  app.get('/api/runs/health', async c => c.json(await claudeHealth()));

  app.post('/api/runs/trigger', async c => {
    const data = runInputSchema.parse(await body(c));
    if (data.playbook === 'onboardingBootstrap') onboardingInputSchema.parse(data.input);
    return c.json({ id: runner.trigger(data.playbook, data.input) }, 202);
  });

  app.post('/api/runs/:id/cancel', c => c.json({ cancelled: runner.cancel(c.req.param('id')) }));

  app.get('/api/copilot/messages', c => c.json(all('SELECT * FROM copilot_messages WHERE thread_key=? ORDER BY created_at', c.req.query('thread_key') || 'default')));

  app.post('/api/copilot/ask', async c => c.json({ id: runner.trigger('copilot', copilotInputSchema.parse(await body(c))) }, 202));
}
