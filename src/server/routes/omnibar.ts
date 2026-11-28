import type { Hono } from 'hono';
import { dispatchSchema } from '../../shared/schemas';
import type { RouteContext } from './context';

export function registerOmnibarRoutes(app: Hono, ctx: RouteContext) {
  const { runner, body } = ctx;

  app.post('/api/omnibar/dispatch', async c => {
    const data = dispatchSchema.parse(await body(c));
    const text = data.text;
    const requestedMode = data.mode ?? 'auto';
    const isMissionVerb = /^(?:please\s+|(?:can|could|would) you\s+)*(?:find|hunt|scan|search|map|research|look up|which|what|where|list|identify|discover)\b/i.test(text);
    const isFirsthandNote = !isMissionVerb && (/^note:/i.test(text)
      || /\b(?:met|spoke|talked (?:to|with)|(?:had|grabbed) (?:lunch|dinner|coffee)|ran into|called|got a call|conversation|introduced|referred|approved|committed)\b/i.test(text));
    const mode = requestedMode === 'auto' ? (isFirsthandNote ? 'note' : 'mission') : requestedMode;
    return c.json({ id: runner.trigger(mode === 'note' ? 'noteCaptureEnrich' : 'customMission', { text }), mode }, 202);
  });
}
