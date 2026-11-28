import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export type ReasoningEffort = 'low' | 'medium' | 'high';

/** Research is web-only plus read access to the workspace; no shell, edits, MCP servers, skills or user settings. */
const RESEARCH_TOOLS = ['WebSearch', 'WebFetch', 'Read', 'Glob', 'Grep'];

/** Resolve without embedding a particular operator's home directory. */
export function resolveClaudeBinary(): string {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  const local = join(homedir(), '.local/bin/claude');
  if (existsSync(local)) return local;
  return Bun.which('claude') ?? 'claude';
}

export async function claudeHealth() {
  const binary = resolveClaudeBinary();
  try {
    const version = Bun.spawn([binary, '--version'], { stdout: 'pipe', stderr: 'pipe' });
    const [stdout, stderr, code] = await Promise.all([new Response(version.stdout).text(), new Response(version.stderr).text(), version.exited]);
    let hasAuth = Boolean(process.env.ANTHROPIC_API_KEY);
    if (!hasAuth && code === 0) {
      const auth = Bun.spawn([binary, 'auth', 'status'], { stdout: 'pipe', stderr: 'pipe' });
      const [text] = await Promise.all([new Response(auth.stdout).text(), auth.exited]);
      try { hasAuth = Boolean((JSON.parse(text) as { loggedIn?: boolean }).loggedIn); } catch { hasAuth = false; }
    }
    return { ok: code === 0, hasAuth, binary, version: stdout.trim(), error: code === 0 ? null : stderr.trim() };
  } catch (error) {
    return { ok: false, hasAuth: false, binary, version: '', error: String(error) };
  }
}

/** Remove `default` annotations so strict structured output schemas accept every property cleanly. */
export function toStrictJsonSchema(schema: unknown): object {
  if (Array.isArray(schema)) return schema.map(item => toStrictJsonSchema(item));
  if (!schema || typeof schema !== 'object') return schema as object;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
    // The Claude CLI rejects a `$schema` dialect declaration it cannot resolve.
    if (key === 'default' || key === '$schema') continue;
    out[key] = Array.isArray(value)
      ? value.map(item => (item && typeof item === 'object' ? toStrictJsonSchema(item) : item))
      : value && typeof value === 'object'
        ? toStrictJsonSchema(value)
        : value;
  }
  return out;
}

export interface AgentRequest {
  workspaceDir: string;
  runId: string;
  prompt: string;
  schema: object;
  reasoningEffort?: ReasoningEffort;
  onEvent?: (event: unknown) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
  persistSession?: boolean;
  resumeSessionId?: string;
}

export interface AgentExecutionResult {
  output: unknown;
  tokensUsed: number | null;
}

const num = (value: unknown) => (typeof value === 'number' ? value : 0);

/** Stream-JSON progress is relayed line by line; the final `result` event carries the schema-validated output. */
export async function executeClaudeWithMeta(request: AgentRequest): Promise<AgentExecutionResult> {
  const runs = join(request.workspaceDir, 'runs');
  mkdirSync(runs, { recursive: true });
  const schemaPath = join(runs, `${request.runId}.schema.json`);
  const outputPath = join(runs, `${request.runId}.output.json`);
  const logPath = join(runs, `${request.runId}.jsonl`);
  const schema = JSON.stringify(toStrictJsonSchema(request.schema));
  writeFileSync(schemaPath, schema);
  const persist = request.persistSession || request.resumeSessionId;
  const baseArgs = [
    '-p', '--output-format', 'stream-json', '--verbose',
    '--json-schema', schema,
    '--effort', request.reasoningEffort ?? 'high',
    '--tools', RESEARCH_TOOLS.join(','), '--allowedTools', RESEARCH_TOOLS.join(','), '--permission-mode', 'dontAsk',
    '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands',
    ...(process.env.CLAUDE_MODEL ? ['--model', process.env.CLAUDE_MODEL] : []),
    ...(persist ? [] : ['--no-session-persistence']),
  ];
  const timeoutSignal = AbortSignal.timeout(request.timeoutMs ?? 480_000);
  const combinedSignal = request.signal ? AbortSignal.any([request.signal, timeoutSignal]) : timeoutSignal;
  const spawnOnce = async (args: string[]) => {
    // Session files are keyed by cwd, so a fixed cwd keeps copilot resumes working.
    const child = Bun.spawn([resolveClaudeBinary(), ...args], {
      cwd: resolve(request.workspaceDir), stdin: 'pipe', stdout: 'pipe', stderr: 'pipe', signal: combinedSignal, env: { ...process.env },
    });
    child.stdin.write(request.prompt);
    child.stdin.end();
    const stderrPromise = new Response(child.stderr).text();
    const reader = child.stdout.getReader();
    const decoder = new TextDecoder();
    let pending = '', log = '';
    let result: Record<string, unknown> | null = null;
    const receive = (line: string) => {
      if (!line.trim()) return;
      try {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        if (parsed.type === 'result') result = parsed;
        request.onEvent?.(parsed);
      } catch {
        request.onEvent?.({ type: 'output', text: line });
      }
    };
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      log += chunk; pending += chunk;
      const lines = pending.split('\n'); pending = lines.pop() ?? '';
      for (const line of lines) receive(line);
    }
    pending += decoder.decode();
    receive(pending);
    writeFileSync(logPath, log);
    const [code, stderr] = await Promise.all([child.exited, stderrPromise]);
    return { code, stderr, final: result as Record<string, unknown> | null };
  };
  let { code, stderr, final } = await spawnOnce(request.resumeSessionId ? [...baseArgs, '--resume', request.resumeSessionId] : baseArgs);
  // Threads recorded before the switch to Claude (or whose session files were removed) cannot be resumed; start fresh.
  const missingSession = (final?.errors as unknown[] | undefined)?.some(error => String(error).startsWith('No conversation found'));
  if (request.resumeSessionId && missingSession && !combinedSignal.aborted) ({ code, stderr, final } = await spawnOnce(baseArgs));
  if (timeoutSignal.aborted && !request.signal?.aborted) throw new Error(`Claude research run timed out after ${(request.timeoutMs ?? 480_000) / 1000} seconds`);
  if (final?.is_error || (final && final.subtype !== 'success')) {
    throw new Error(`Claude run failed (${String(final.subtype)}): ${String(final.result ?? (final.errors as unknown[] | undefined)?.join('; ') ?? '')}`.trim());
  }
  if (code !== 0) throw new Error(`Claude exited with status ${code}: ${stderr.trim()}`);
  if (!final || final.structured_output === undefined || final.structured_output === null) throw new Error('Claude did not return structured output');
  writeFileSync(outputPath, JSON.stringify(final.structured_output, null, 2));
  const usage = (final.usage ?? {}) as Record<string, unknown>;
  const tokens = num(usage.input_tokens) + num(usage.cache_creation_input_tokens) + num(usage.cache_read_input_tokens) + num(usage.output_tokens);
  return { output: final.structured_output, tokensUsed: tokens > 0 ? tokens : null };
}

export async function executeClaude(request: AgentRequest): Promise<unknown> {
  const result = await executeClaudeWithMeta(request);
  return result.output;
}
