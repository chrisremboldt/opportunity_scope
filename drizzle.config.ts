import { join, resolve } from 'node:path';

const workspaceDir = resolve(process.env.SCOPE_WORKSPACE_DIR ?? './workspace');

export default {
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: {
    url: join(workspaceDir, 'db', 'opportunity_scope.sqlite'),
  },
};
