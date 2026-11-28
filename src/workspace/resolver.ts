import { mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
export function resolveWorkspaceDir(path = process.env.SCOPE_WORKSPACE_DIR ?? './workspace'): string { return resolve(path); }
export function ensureWorkspaceDirs(workspaceDir: string): void {
  for (const path of ['pack','state','briefs/pursuits','excerpts','db','runs','backups']) mkdirSync(join(workspaceDir,path), { recursive:true });
}
