import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export type ReasoningEffort = 'low' | 'medium' | 'high';
export type AgentProvider = 'claude' | 'codex' | 'antigravity';

export interface ProviderHealth {
  ok: boolean;
  hasAuth: boolean;
  binary: string;
  version: string;
  error: string | null;
}

export interface AgentHealth extends ProviderHealth {
  provider: AgentProvider;
  providers: {
    claude: ProviderHealth;
    codex: ProviderHealth;
    antigravity: ProviderHealth;
  };
}

/** Research is web-only plus read access to the workspace; no shell, edits, MCP servers, skills or user settings. */
const RESEARCH_TOOLS = ['WebSearch', 'WebFetch', 'Read', 'Glob', 'Grep'];

/** Resolve without embedding a particular operator's home directory. */
export function resolveClaudeBinary(): string {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  const local = join(homedir(), '.local/bin/claude');
  if (existsSync(local)) return local;
  return Bun.which('claude') ?? 'claude';
}

export function resolveCodexBinary(): string {
  if (process.env.CODEX_BIN) return process.env.CODEX_BIN;
  for (const candidate of [
    join(homedir(), '.local/bin/codex'),
    '/opt/homebrew/bin/codex',
    '/usr/local/bin/codex',
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return Bun.which('codex') ?? 'codex';
}

/** The Antigravity CLI installs as `agy`; the desktop app alone does not provide it. */
export function resolveAntigravityBinary(): string {
  if (process.env.AGY_BIN) return process.env.AGY_BIN;
  for (const candidate of [
    join(homedir(), '.local/bin/agy'),
    '/opt/homebrew/bin/agy',
    '/usr/local/bin/agy',
    join(homedir(), 'AppData/Local/agy/bin/agy.exe'),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return Bun.which('agy') ?? 'agy';
}

async function probeClaudeHealth(): Promise<ProviderHealth> {
  const binary = resolveClaudeBinary();
  try {
    const version = Bun.spawn([binary, '--version'], { stdout: 'pipe', stderr: 'pipe' });
    const [stdout, stderr, code] = await Promise.all([
      new Response(version.stdout).text(),
      new Response(version.stderr).text(),
      version.exited,
    ]);
    let hasAuth = Boolean(process.env.ANTHROPIC_API_KEY);
    if (!hasAuth && code === 0) {
      const auth = Bun.spawn([binary, 'auth', 'status'], { stdout: 'pipe', stderr: 'pipe' });
      const [text] = await Promise.all([new Response(auth.stdout).text(), auth.exited]);
      try {
        hasAuth = Boolean((JSON.parse(text) as { loggedIn?: boolean }).loggedIn);
      } catch {
        hasAuth = false;
      }
    }
    return { ok: code === 0, hasAuth, binary, version: stdout.trim(), error: code === 0 ? null : stderr.trim() };
  } catch (error) {
    return { ok: false, hasAuth: false, binary, version: '', error: String(error) };
  }
}

async function probeCodexHealth(): Promise<ProviderHealth> {
  const binary = resolveCodexBinary();
  try {
    const version = Bun.spawn([binary, '--version'], { stdout: 'pipe', stderr: 'pipe' });
    const [stdout, stderr, code] = await Promise.all([
      new Response(version.stdout).text(),
      new Response(version.stderr).text(),
      version.exited,
    ]);
    // `codex exec` reads CODEX_API_KEY; any other credential is confirmed by `codex login status`.
    let hasAuth = Boolean(process.env.CODEX_API_KEY);
    if (!hasAuth && code === 0) {
      const auth = Bun.spawn([binary, 'login', 'status'], { stdout: 'pipe', stderr: 'pipe' });
      const [authOut, authErr, authCode] = await Promise.all([
        new Response(auth.stdout).text(),
        new Response(auth.stderr).text(),
        auth.exited,
      ]);
      const trimmed = authOut.trim();
      if (trimmed.startsWith('{')) {
        try {
          const parsed = JSON.parse(trimmed) as { loggedIn?: boolean };
          hasAuth = parsed.loggedIn !== undefined ? Boolean(parsed.loggedIn) : authCode === 0;
        } catch {
          hasAuth = false;
        }
      } else {
        const combined = `${authOut}\n${authErr}`.toLowerCase();
        hasAuth =
          authCode === 0 &&
          !combined.includes('not logged in') &&
          !combined.includes('loggedin: false') &&
          !combined.includes('"loggedin":false');
      }
    }
    return { ok: code === 0, hasAuth, binary, version: stdout.trim(), error: code === 0 ? null : stderr.trim() };
  } catch (error) {
    return { ok: false, hasAuth: false, binary, version: '', error: String(error) };
  }
}

/**
 * The Antigravity CLI has no login-status command and keeps its sign-in in the OS keyring, so
 * credentials are confirmed by a call that needs them: listing the account's models.
 */
async function probeAntigravityHealth(): Promise<ProviderHealth> {
  const binary = resolveAntigravityBinary();
  try {
    const version = Bun.spawn([binary, '--version'], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
    const [stdout, stderr, code] = await Promise.all([
      new Response(version.stdout).text(),
      new Response(version.stderr).text(),
      version.exited,
    ]);
    let hasAuth = false;
    if (code === 0) {
      const models = Bun.spawn([binary, 'models'], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', signal: AbortSignal.timeout(15_000), env: { ...process.env } });
      const [modelsOut, modelsErr, modelsCode] = await Promise.all([
        new Response(models.stdout).text(),
        new Response(models.stderr).text(),
        models.exited,
      ]);
      const combined = `${modelsOut}\n${modelsErr}`.toLowerCase();
      hasAuth = modelsCode === 0 && modelsOut.trim().length > 0 && !/authentication required|not (logged|signed) in|please (log|sign) in/.test(combined);
    }
    return { ok: code === 0, hasAuth, binary, version: stdout.trim(), error: code === 0 ? null : stderr.trim() };
  } catch (error) {
    return { ok: false, hasAuth: false, binary, version: '', error: String(error) };
  }
}

const PROVIDER_ORDER: AgentProvider[] = ['claude', 'codex', 'antigravity'];

function configuredProviderMode(): 'auto' | AgentProvider {
  const raw = (process.env.SCOPE_AGENT_PROVIDER ?? 'auto').trim().toLowerCase();
  if (!raw || raw === 'auto') return 'auto';
  if (raw === 'claude' || raw === 'codex' || raw === 'antigravity') return raw;
  if (raw === 'agy') return 'antigravity';
  throw new Error(`Unsupported SCOPE_AGENT_PROVIDER "${process.env.SCOPE_AGENT_PROVIDER}". Expected "auto", "claude", "codex", or "antigravity".`);
}

/** An explicit binary override names the runner outright, without probing the others. */
function providerFromBinaryOverride(): AgentProvider | null {
  if (process.env.CLAUDE_BIN) return 'claude';
  if (process.env.CODEX_BIN) return 'codex';
  if (process.env.AGY_BIN) return 'antigravity';
  return null;
}

function selectProviderFromProbes(mode: 'auto' | AgentProvider, probes: Record<AgentProvider, ProviderHealth>): AgentProvider {
  if (mode !== 'auto') return mode;
  return (
    providerFromBinaryOverride() ??
    PROVIDER_ORDER.find(name => probes[name].ok && probes[name].hasAuth) ??
    PROVIDER_ORDER.find(name => probes[name].ok) ??
    'claude'
  );
}

async function probeAllProviders(): Promise<Record<AgentProvider, ProviderHealth>> {
  const [claude, codex, antigravity] = await Promise.all([probeClaudeHealth(), probeCodexHealth(), probeAntigravityHealth()]);
  return { claude, codex, antigravity };
}

export async function resolveAgentProvider(): Promise<AgentProvider> {
  const mode = configuredProviderMode();
  if (mode !== 'auto') return mode;
  return providerFromBinaryOverride() ?? selectProviderFromProbes(mode, await probeAllProviders());
}

export async function agentHealth(): Promise<AgentHealth> {
  const mode = configuredProviderMode();
  const providers = await probeAllProviders();
  const provider = selectProviderFromProbes(mode, providers);
  return {
    ...providers[provider],
    provider,
    providers,
  };
}

export async function claudeHealth(): Promise<AgentHealth> {
  return agentHealth();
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

/** OpenAI / Codex `--output-schema` requires every object node with properties to set `additionalProperties: false` and list all keys in `required`. */
export function toCodexJsonSchema(schema: unknown): object {
  const normalize = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(item => normalize(item));
    if (!node || typeof node !== 'object') return node;
    const src = node as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(src)) {
      if ((key === 'properties' || key === '$defs' || key === 'definitions') && value && typeof value === 'object' && !Array.isArray(value)) {
        const mapped: Record<string, unknown> = {};
        for (const [propKey, propSchema] of Object.entries(value as Record<string, unknown>)) {
          mapped[propKey] = normalize(propSchema);
        }
        out[key] = mapped;
      } else if (Array.isArray(value)) {
        out[key] = value.map(item => normalize(item));
      } else if (value && typeof value === 'object') {
        out[key] = normalize(value);
      } else {
        out[key] = value;
      }
    }
    const isObjectType = out.type === 'object' || (Array.isArray(out.type) && out.type.includes('object'));
    if (isObjectType) {
      if (out.properties && typeof out.properties === 'object' && !Array.isArray(out.properties)) {
        out.additionalProperties = false;
        out.required = Object.keys(out.properties as Record<string, unknown>);
      } else if (out.additionalProperties === undefined) {
        out.additionalProperties = false;
      }
    }
    return out;
  };
  return normalize(toStrictJsonSchema(schema)) as object;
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

function parseStructuredJsonText(raw: string, label = 'Codex'): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fenced?.[1]) return JSON.parse(fenced[1].trim());
    throw new Error(`${label} output was not valid JSON: ${trimmed.slice(0, 200)}`);
  }
}

async function executeCodexWithMeta(request: AgentRequest): Promise<AgentExecutionResult> {
  const runs = join(request.workspaceDir, 'runs');
  mkdirSync(runs, { recursive: true });
  const schemaPath = join(runs, `${request.runId}.schema.json`);
  const outputPath = join(runs, `${request.runId}.output.json`);
  const logPath = join(runs, `${request.runId}.jsonl`);
  const codexSchema = JSON.stringify(toCodexJsonSchema(request.schema));
  writeFileSync(schemaPath, codexSchema);

  const persist = Boolean(request.persistSession || request.resumeSessionId);
  const modelArgs = process.env.CODEX_MODEL ? ['-m', process.env.CODEX_MODEL] : [];
  // Codex defaults to a cached search index; research needs current pages.
  const searchArgs = ['-c', 'web_search="live"'];
  const normalArgs = [
    'exec',
    ...searchArgs,
    '--json',
    '--output-schema',
    schemaPath,
    '-o',
    outputPath,
    '--sandbox',
    'read-only',
    '--skip-git-repo-check',
    ...modelArgs,
    ...(persist ? [] : ['--ephemeral']),
    '-',
  ];
  const resumeArgs = request.resumeSessionId
    ? [
        'exec',
        ...searchArgs,
        'resume',
        request.resumeSessionId,
        '--json',
        '-o',
        outputPath,
        '--skip-git-repo-check',
        ...modelArgs,
        '-',
      ]
    : null;

  const timeoutSignal = AbortSignal.timeout(request.timeoutMs ?? 480_000);
  const combinedSignal = request.signal ? AbortSignal.any([request.signal, timeoutSignal]) : timeoutSignal;

  const spawnOnce = async (args: string[]) => {
    rmSync(outputPath, { force: true });
    const child = Bun.spawn([resolveCodexBinary(), ...args], {
      cwd: resolve(request.workspaceDir),
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
      signal: combinedSignal,
      env: { ...process.env },
    });
    child.stdin.write(request.prompt);
    child.stdin.end();
    const stderrPromise = new Response(child.stderr).text();
    const reader = child.stdout.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    let log = '';
    let usage: Record<string, unknown> | null = null;
    let lastAgentText: string | null = null;
    let structuredFromStream: unknown = undefined;
    const streamErrors: string[] = [];

    const receive = (line: string) => {
      if (!line.trim()) return;
      try {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        if (parsed.type === 'thread.started' && typeof parsed.thread_id === 'string') {
          request.onEvent?.({ type: 'system', subtype: 'init', session_id: parsed.thread_id });
          return;
        }
        if ((parsed.type === 'item.started' || parsed.type === 'item.completed') && parsed.item && typeof parsed.item === 'object') {
          const item = parsed.item as Record<string, unknown>;
          if (item.type === 'web_search') {
            request.onEvent?.({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'WebSearch', input: item }] } });
          } else if (item.type === 'command_execution') {
            request.onEvent?.({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: item }] } });
          } else if (item.type === 'reasoning' && typeof item.text === 'string') {
            request.onEvent?.({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: item.text }] } });
          } else if (item.type === 'agent_message' && typeof item.text === 'string') {
            lastAgentText = item.text;
          }
        }
        if (parsed.type === 'turn.completed' && parsed.usage && typeof parsed.usage === 'object') {
          usage = parsed.usage as Record<string, unknown>;
        }
        if (parsed.type === 'result') {
          if (parsed.usage && typeof parsed.usage === 'object') usage = parsed.usage as Record<string, unknown>;
          if (parsed.structured_output !== undefined) structuredFromStream = parsed.structured_output;
        }
        if (parsed.type === 'error' || parsed.type === 'turn.failed') {
          const errObj = parsed.error && typeof parsed.error === 'object' ? (parsed.error as Record<string, unknown>) : null;
          const message =
            typeof parsed.message === 'string'
              ? parsed.message
              : typeof errObj?.message === 'string'
                ? errObj.message
                : JSON.stringify(parsed);
          streamErrors.push(message);
        }
        request.onEvent?.(parsed);
      } catch {
        request.onEvent?.({ type: 'output', text: line });
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      log += chunk;
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) receive(line);
    }
    pending += decoder.decode();
    receive(pending);
    writeFileSync(logPath, log);
    const [code, stderr] = await Promise.all([child.exited, stderrPromise]);
    // Assigned inside `receive`, which control-flow analysis cannot see.
    return {
      code,
      stderr,
      usage: usage as Record<string, unknown> | null,
      lastAgentText: lastAgentText as string | null,
      structuredFromStream,
      streamErrors,
    };
  };

  let attempt = await spawnOnce(resumeArgs ?? normalArgs);
  // A thread that cannot be resumed (removed, recorded by another provider, or refused by this
  // Codex version) starts fresh rather than failing the copilot turn.
  if (resumeArgs && (attempt.code !== 0 || attempt.streamErrors.length > 0) && !combinedSignal.aborted) {
    attempt = await spawnOnce(normalArgs);
  }

  if (timeoutSignal.aborted && !request.signal?.aborted) {
    throw new Error(`Codex research run timed out after ${(request.timeoutMs ?? 480_000) / 1000} seconds`);
  }
  if (attempt.code !== 0) {
    const detail = (attempt.stderr.trim() || attempt.streamErrors.join('; ')).trim();
    throw new Error(`Codex exited with status ${attempt.code}${detail ? `: ${detail}` : ''}`);
  }

  let output: unknown = undefined;
  if (existsSync(outputPath)) {
    const fileText = readFileSync(outputPath, 'utf8');
    if (fileText.trim()) output = parseStructuredJsonText(fileText);
  }
  if ((output === undefined || output === null) && attempt.structuredFromStream !== undefined && attempt.structuredFromStream !== null) {
    output = attempt.structuredFromStream;
  }
  if ((output === undefined || output === null) && attempt.lastAgentText) {
    output = parseStructuredJsonText(attempt.lastAgentText);
  }
  if (output === undefined || output === null) {
    throw new Error('Codex did not return structured output');
  }

  writeFileSync(outputPath, JSON.stringify(output, null, 2));
  const usage = attempt.usage ?? {};
  const tokens = num(usage.input_tokens) + num(usage.cached_input_tokens) + num(usage.output_tokens);
  return { output, tokensUsed: tokens > 0 ? tokens : null };
}

/** Antigravity takes the prompt as an argument, so a prompt near the OS argument limit is handed over as a workspace file instead. */
const ANTIGRAVITY_INLINE_PROMPT_BYTES = process.platform === 'win32' ? 24_000 : 100_000;

/**
 * Applied to the one run through `--settings` and never saved. Left to itself a headless run
 * approves shell commands on its own and reaches for `curl`, so research is held to web tools and
 * workspace reads here instead of with `--dangerously-skip-permissions`.
 */
const ANTIGRAVITY_RUN_SETTINGS = JSON.stringify({
  permissions: { allow: ['read_url(*)', 'read_file(*)'], deny: ['command(*)', 'write_file(*)'] },
});

const ANTIGRAVITY_PREAMBLE =
  'Runner note: this is a headless run. Shell commands and file writes are disabled, so do not try curl, wget or scripts. ' +
  'Do all live research with your web search tool (and a URL-reading tool if you have one), and cite the URLs it returns.\n\n';

const isWebTool = (name: string) => /search|url|browser|web/i.test(name);

const GROUNDING_REDIRECT = /^https:\/\/vertexaisearch\.cloud\.google\.com\/grounding-api-redirect\//;

async function followRedirectOnce(url: string): Promise<string | null> {
  try {
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
    const location = response.headers.get('location');
    return location && /^https?:\/\//i.test(location) ? location : null;
  } catch {
    return null;
  }
}

/**
 * Antigravity's search tool cites pages through temporary Google redirect links. Each is swapped
 * for the page it points to, so saved sources stay readable; a link that cannot be followed is kept.
 */
export async function resolveSearchRedirects(output: unknown, follow: (url: string) => Promise<string | null> = followRedirectOnce): Promise<unknown> {
  const links = new Set<string>();
  const collect = (node: unknown): void => {
    if (typeof node === 'string') {
      if (GROUNDING_REDIRECT.test(node)) links.add(node);
    } else if (Array.isArray(node)) node.forEach(collect);
    else if (node && typeof node === 'object') Object.values(node).forEach(collect);
  };
  collect(output);
  if (links.size === 0) return output;
  const resolved = new Map<string, string>();
  const queue = [...links];
  await Promise.all(
    Array.from({ length: Math.min(8, queue.length) }, async () => {
      for (let link = queue.pop(); link; link = queue.pop()) {
        const target = await follow(link);
        if (target) resolved.set(link, target);
      }
    }),
  );
  const swap = (node: unknown): unknown =>
    typeof node === 'string'
      ? (resolved.get(node) ?? node)
      : Array.isArray(node)
        ? node.map(swap)
        : node && typeof node === 'object'
          ? Object.fromEntries(Object.entries(node).map(([key, value]) => [key, swap(value)]))
          : node;
  return swap(output);
}

/**
 * Headless Antigravity (`agy -p`): stream-json lines are keyed by `event` with the payload nested
 * under the same name, and the final `result` event carries `structured_output` for `--json-schema`.
 * A tool the run may not use ends in state `ERROR` while the run carries on and still exits 0, so
 * research that lost every web request that way is rejected rather than saved.
 */
async function executeAntigravityWithMeta(request: AgentRequest): Promise<AgentExecutionResult> {
  const runs = join(request.workspaceDir, 'runs');
  mkdirSync(runs, { recursive: true });
  const schemaPath = join(runs, `${request.runId}.schema.json`);
  const outputPath = join(runs, `${request.runId}.output.json`);
  const logPath = join(runs, `${request.runId}.jsonl`);
  writeFileSync(schemaPath, JSON.stringify(toStrictJsonSchema(request.schema)));

  const prompt = ANTIGRAVITY_PREAMBLE + request.prompt;
  let promptArg = prompt;
  if (Buffer.byteLength(prompt, 'utf8') > ANTIGRAVITY_INLINE_PROMPT_BYTES) {
    writeFileSync(join(runs, `${request.runId}.prompt.md`), prompt);
    promptArg = `Read the file runs/${request.runId}.prompt.md in the current directory in full and carry out its instructions exactly. Your final answer must satisfy the required JSON schema.`;
  }

  const baseArgs = [
    '--output-format', 'stream-json',
    '--json-schema', schemaPath,
    // Sent as typed (no slash-command or skill expansion), inside the OS sandbox, under run-only permissions.
    '--disable-slash-commands',
    '--sandbox',
    '--settings', ANTIGRAVITY_RUN_SETTINGS,
    ...(process.env.AGY_MODEL ? ['--model', process.env.AGY_MODEL] : []),
  ];
  const normalArgs = [...baseArgs, '-p', promptArg];
  const resumeArgs = request.resumeSessionId ? [...baseArgs, '--conversation', request.resumeSessionId, '-p', promptArg] : null;

  const timeoutSignal = AbortSignal.timeout(request.timeoutMs ?? 480_000);
  const combinedSignal = request.signal ? AbortSignal.any([request.signal, timeoutSignal]) : timeoutSignal;

  const spawnOnce = async (args: string[]) => {
    rmSync(outputPath, { force: true });
    // Conversations are scoped to the directory they started in, so a fixed cwd keeps copilot resumes working.
    const child = Bun.spawn([resolveAntigravityBinary(), ...args], {
      cwd: resolve(request.workspaceDir),
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      signal: combinedSignal,
      env: { ...process.env },
    });
    const stderrPromise = new Response(child.stderr).text();
    const reader = child.stdout.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    let log = '';
    let result: Record<string, unknown> | null = null;
    let webToolsSucceeded = 0;
    const seenToolSteps = new Set<string>();
    const deniedWebTools: string[] = [];

    const receive = (line: string) => {
      if (!line.trim()) return;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(line) as Record<string, unknown>;
      } catch {
        request.onEvent?.({ type: 'output', text: line });
        return;
      }
      const payload = (key: string) => (parsed[key] && typeof parsed[key] === 'object' ? (parsed[key] as Record<string, unknown>) : {});
      if (parsed.event === 'init') {
        const id = parsed.conversation_id ?? payload('init').conversation_id;
        if (typeof id === 'string') request.onEvent?.({ type: 'system', subtype: 'init', session_id: id });
      } else if (parsed.event === 'step_update') {
        const step = payload('step_update');
        if (step.step_type === 'tool') {
          const info = step.tool_info && typeof step.tool_info === 'object' ? (step.tool_info as Record<string, unknown>) : {};
          const toolName = String(step.tool_name ?? info.name ?? 'tool');
          const key = String(step.step_index ?? toolName);
          if (!seenToolSteps.has(key)) {
            seenToolSteps.add(key);
            const name = /search/i.test(toolName) ? 'WebSearch' : isWebTool(toolName) ? 'WebFetch' : 'Read';
            request.onEvent?.({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input: info.parameters ?? info }] } });
          }
          // A finished tool step is DONE, or ERROR with `tool_info.error`; only web tools decide whether research was grounded.
          if (isWebTool(toolName) && (step.state === 'DONE' || step.state === 'ERROR')) {
            const toolError = info.error && typeof info.error === 'object' ? (info.error as Record<string, unknown>) : null;
            if (step.state === 'DONE' && !toolError) webToolsSucceeded++;
            else if (/permission|denied|approval|not allowed/i.test(String(toolError?.message ?? ''))) deniedWebTools.push(toolName);
          }
        }
      } else if (parsed.event === 'result') {
        result = payload('result');
      }
      request.onEvent?.(parsed);
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      log += chunk;
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) receive(line);
    }
    pending += decoder.decode();
    receive(pending);
    writeFileSync(logPath, log);
    const [code, stderr] = await Promise.all([child.exited, stderrPromise]);
    // Assigned inside `receive`, which control-flow analysis cannot see.
    return { code, stderr, final: result as Record<string, unknown> | null, webToolsSucceeded, deniedWebTools };
  };

  const succeeded = (attempt: { code: number; final: Record<string, unknown> | null }) =>
    attempt.code === 0 && attempt.final !== null && String(attempt.final.status ?? 'SUCCESS') === 'SUCCESS';

  let attempt = await spawnOnce(resumeArgs ?? normalArgs);
  // A conversation that cannot be resumed (removed, or recorded by another provider) starts fresh
  // rather than failing the copilot turn.
  if (resumeArgs && !succeeded(attempt) && !combinedSignal.aborted) attempt = await spawnOnce(normalArgs);

  if (timeoutSignal.aborted && !request.signal?.aborted) {
    throw new Error(`Antigravity research run timed out after ${(request.timeoutMs ?? 480_000) / 1000} seconds`);
  }
  const { final } = attempt;
  // The result event states the failure; stderr repeats it as `error: ...` plus a machine-readable AGY_ERROR line.
  const stderrError = attempt.stderr.split('\n').map(line => line.trim()).find(line => /^error:/i.test(line))?.replace(/^error:\s*/i, '');
  const detail = (typeof final?.error === 'string' && final.error.trim()) || stderrError || attempt.stderr.trim();
  if (/authentication required/i.test(`${detail} ${attempt.stderr}`)) {
    throw new Error('Antigravity is not signed in. Run `agy` once in a terminal to sign in, then run this again.');
  }
  if (/quota|RESOURCE_EXHAUSTED/i.test(`${detail} ${attempt.stderr}`)) {
    throw new Error(`Antigravity usage limit reached: ${detail} Run \`agy usage\` to see each allowance; AGY_MODEL can select a model from \`agy models\` that still has some.`);
  }
  if (final && String(final.status ?? 'SUCCESS') !== 'SUCCESS') {
    throw new Error(`Antigravity run failed (${String(final.status)})${detail ? `: ${detail}` : ''}`);
  }
  if (attempt.code !== 0) throw new Error(`Antigravity exited with status ${attempt.code}${detail ? `: ${detail}` : ''}`);
  // A blocked tool does not stop the run, which would otherwise save research with no live sources behind it.
  if (attempt.deniedWebTools.length > 0 && attempt.webToolsSucceeded === 0) {
    throw new Error(
      `Antigravity blocked web access for this run (${[...new Set(attempt.deniedWebTools)].join(', ')}), so nothing was saved. Check the permissions.deny and permissions.ask rules in ~/.gemini/antigravity-cli/settings.json.`,
    );
  }

  let output: unknown = final?.structured_output;
  if ((output === undefined || output === null) && typeof final?.response === 'string') {
    output = parseStructuredJsonText(final.response, 'Antigravity');
  }
  if (output === undefined || output === null) throw new Error('Antigravity did not return structured output');
  output = await resolveSearchRedirects(output);

  writeFileSync(outputPath, JSON.stringify(output, null, 2));
  const usage = (final?.usage ?? {}) as Record<string, unknown>;
  const tokens = num(usage.total_tokens) || num(usage.input_tokens) + num(usage.output_tokens) + num(usage.thinking_tokens) + num(usage.cache_read_tokens);
  return { output, tokensUsed: tokens > 0 ? tokens : null };
}

/** Stream-JSON progress is relayed line by line; the final `result` event carries the schema-validated output. */
export async function executeClaudeWithMeta(request: AgentRequest): Promise<AgentExecutionResult> {
  const provider = await resolveAgentProvider();
  if (provider === 'codex') return executeCodexWithMeta(request);
  if (provider === 'antigravity') return executeAntigravityWithMeta(request);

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
