import { defineConfig } from '@playwright/test';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const workspace = mkdtempSync(join(tmpdir(), 'scope-e2e-'));
export default defineConfig({ testDir: 'tests/e2e', testMatch: 'smoke.pw.ts', workers: 1, use: { baseURL: 'http://127.0.0.1:5197', launchOptions: existsSync(chrome) ? { executablePath: chrome } : {} }, webServer: { command: 'bun dev', url: 'http://127.0.0.1:5197', reuseExistingServer: false, timeout: 30000, env: { SCOPE_WORKSPACE_DIR: workspace, PORT: '4397', VITE_PORT: '5197', CLAUDE_BIN: join(process.cwd(), 'tests/fixtures/fake-claude.sh') } } });
