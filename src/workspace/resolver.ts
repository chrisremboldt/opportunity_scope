import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
const WORKSPACE_GITIGNORE = `# Runtime artifacts (never commit local SQLite or raw run logs)
db/
runs/
backups/
*.sqlite
*.sqlite-*
.DS_Store
`;
export function resolveWorkspaceDir(path = process.env.SCOPE_WORKSPACE_DIR ?? './workspace'): string { return resolve(path); }
export function ensureWorkspaceDirs(workspaceDir: string): void {
  for (const path of ['pack','state','briefs/pursuits','excerpts','db','runs','backups']) mkdirSync(join(workspaceDir,path), { recursive:true });
  const gitignore = join(workspaceDir, '.gitignore');
  if (!existsSync(gitignore) && !existsSync(join(workspaceDir, 'package.json'))) writeFileSync(gitignore, WORKSPACE_GITIGNORE);
}
