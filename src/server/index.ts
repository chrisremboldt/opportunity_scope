import { serveStatic } from 'hono/bun';
import { bootstrapWorkspace } from '../db/bootstrap';
import { createApp } from './app';
import { exportWorkspaceState } from '../workspace/sync';

const { db, workspaceDir } = bootstrapWorkspace();
const interrupted = db.query(`
  UPDATE agent_runs SET status='failed', completed_at=?,
    error_message='The server stopped before this run finished. Saved records are available.'
  WHERE status IN ('queued', 'running')
`).run(new Date().toISOString());
if (interrupted.changes) exportWorkspaceState(db, workspaceDir);
const app = createApp(db, workspaceDir);
app.use('/*', serveStatic({ root: './dist' }));
app.get('*', serveStatic({ path: './dist/index.html' }));

Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env.PORT || 4310),
  idleTimeout: 255,
  fetch: app.fetch,
});

console.log(`Opportunity Scope listening on http://127.0.0.1:${process.env.PORT || 4310}`);
