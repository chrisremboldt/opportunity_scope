import {
  addWorkspaceIndustry,
  applyWorkspacePack,
  getScopeStatus,
  getTodayBriefing,
  getWorkspaceDossier,
  getWorkspaceRuns,
  listWorkspaceIndustries,
  listWorkspacePursuits,
  triggerWorkspaceRun,
  type IndustryFilter,
} from '../cli/scope';
import { resolveWorkspaceDir } from '../workspace/resolver';

const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  '2024-11-05',
  '2025-03-26',
  '2025-06-18',
  '2025-11-25',
]);

export const MCP_TOOLS = [
  {
    name: 'scope_status',
    description:
      'Inspect Opportunity Scope workspace status, operator profile & geography mode, CENSUS_API_KEY configuration, active research agent health (Claude Code, OpenAI Codex, or Antigravity CLI), local server reachability, 3-step funnel counts, and recommended next step.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'scope_configure_pack',
    description:
      'Configure or update the Opportunity Scope operator pack: operator profile (including geography_mode: local_tiers | cities | states | us_national, target_states, target_cities, buyer size bands, allow_cold_outreach, engagement targets), capabilities, commercial offerings, custom industries, local_orgs, and operator_thesis_md.',
    inputSchema: {
      type: 'object',
      properties: {
        profile: {
          type: 'object',
          description:
            'Operator profile fields (e.g. name, headline, bio_summary, geography_mode: "local_tiers" | "cities" | "states" | "us_national", target_states, target_cities, home_city, home_state, origin_zip, cbsa_code, tier1_cities, tier2_cities, tier3_cities, min_engagement_usd, target_engagement_usd, target_buyer_revenue_min_usd, target_buyer_revenue_max_usd, target_buyer_employee_min, target_buyer_employee_max, prefer_owner_led_buyers, allow_cold_outreach, spendable_bd_budget_usd).',
        },
        capabilities: {
          type: 'array',
          description: 'Operator capabilities ({ name, category, kind: "delivery" | "commercial_relationship" | "domain", proficiency: 1..5, evidence_summary?, transferable_to? }).',
          items: { type: 'object' },
        },
        offerings: {
          type: 'array',
          description:
            'Commercial offerings ({ name, offering_type: "diagnostic_advisory" | "project_service" | "custom_implementation" | "retainer_managed" | "training_workshop" | "product_licensing" | "fractional_or_employment" | "partnership", typical_price_min_usd?, typical_price_max_usd?, typical_duration_weeks?, solo_deliverable?, description? }).',
          items: { type: 'object' },
        },
        industries: {
          type: 'array',
          description: 'Optional custom industry verticals ({ name, slug?, naics_codes?, category_type?, description?, aliases? }).',
          items: { type: 'object' },
        },
        local_orgs: {
          type: 'array',
          description: 'Optional networking organizations, chambers, or trade associations ({ name, website?, city?, state?, org_type? }).',
          items: { type: 'object' },
        },
        operator_thesis_md: {
          type: 'string',
          description: 'Markdown thesis describing operator positioning, ideal customers, and constraints.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'scope_list_industries',
    description: 'List workspace industries with Census/macro metrics, scores, and Step 1 (scanned), Step 2 (deepDive + valueChainNodes), and Step 3 (localOpportunities) funnel status.',
    inputSchema: {
      type: 'object',
      properties: {
        filter: {
          type: 'string',
          enum: ['all', 'unscanned', 'unmapped', 'ready', 'local'],
          description: 'Filter industries by research stage (default: "all").',
        },
        include_dismissed: {
          type: 'boolean',
          description: 'Include dismissed industries when true.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'scope_add_industry',
    description: 'Add or update a custom target industry vertical in SQLite and workspace state.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Display name of the target industry vertical.' },
        naics_codes: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional 2-to-6-digit NAICS codes (e.g. ["541511", "541512"]).',
        },
        category_type: {
          type: 'string',
          enum: ['naics_sector', 'custom_cross_naics'],
          description: 'Sector classification type.',
        },
        description: { type: 'string', description: 'Optional description of the vertical and target sub-niches.' },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'scope_trigger_run',
    description:
      'Trigger an autonomous Opportunity Scope research playbook (macroScan, industryDeepDive, localMarketHunt, eventScout, customMission, or noteCaptureEnrich). Uses the running local HTTP server if online so the live web UI updates in real time; otherwise runs directly in-process.',
    inputSchema: {
      type: 'object',
      properties: {
        playbook: {
          type: 'string',
          enum: ['macroScan', 'industryDeepDive', 'localMarketHunt', 'eventScout', 'customMission', 'noteCaptureEnrich'],
          description: 'Playbook to execute.',
        },
        industry: {
          type: 'string',
          description: 'Industry ID, slug, or name (required for industryDeepDive; optional scope for macroScan, localMarketHunt, eventScout).',
        },
        text: {
          type: 'string',
          description: 'Mission prompt (for customMission / eventScout) or firsthand field note text (required for noteCaptureEnrich).',
        },
        naics: {
          type: 'string',
          description: 'Optional NAICS filter for macroScan.',
        },
        wait: {
          type: 'boolean',
          description: 'When dispatching via a running local server, wait for completion before returning (default: false on live server; always waits when running in-process).',
        },
      },
      required: ['playbook'],
      additionalProperties: false,
    },
  },
  {
    name: 'scope_get_runs',
    description: 'Check status, token usage, records written, and result summaries of recent or running research jobs.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Optional specific run ID.' },
        status: {
          type: 'string',
          enum: ['queued', 'running', 'completed', 'failed', 'cancelled'],
          description: 'Optional status filter.',
        },
        limit: { type: 'number', description: 'Maximum number of runs to return (default: 20).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'scope_list_pursuits',
    description: 'List ranked target companies and pursuits with handshake scores, coverage, buying authority, and primary opportunity stage.',
    inputSchema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['all', 'target', 'pinned', 'active_pursuit', 'dismissed'],
          description: 'Filter by operator pursuit status.',
        },
        tier: { type: 'number', description: 'Optional geographic tier filter (1, 2, 3, or 4).' },
        industry_id: { type: 'string', description: 'Optional industry ID filter.' },
        min_coverage: { type: 'number', description: 'Optional minimum evidence coverage (0 to 1).' },
        limit: { type: 'number', description: 'Optional max results to return.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'scope_get_dossier',
    description:
      'Get the complete company dossier including handshake assessments, decision-makers, warm/outbound relationship paths, opportunities, meetings, upcoming events, cited claims, and counterevidence.',
    inputSchema: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          description: 'Company ID, exact company name, or website domain.',
        },
      },
      required: ['target'],
      additionalProperties: false,
    },
  },
  {
    name: 'scope_today_briefing',
    description: "Read today's Markdown briefing (TODAY.md) along with top pursuits, upcoming events, and scheduled follow-ups.",
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
] as const;

const ALLOWED_TRIGGER_PLAYBOOKS = new Set([
  'macroScan',
  'industryDeepDive',
  'localMarketHunt',
  'eventScout',
  'customMission',
  'noteCaptureEnrich',
]);

async function executeMcpTool(name: string, args: Record<string, unknown>, options?: { workspaceDir?: string }): Promise<unknown> {
  const explicitOverride = Boolean(options?.workspaceDir);
  const workspaceDir = resolveWorkspaceDir(options?.workspaceDir);

  switch (name) {
    case 'scope_status':
      return getScopeStatus(workspaceDir, explicitOverride);

    case 'scope_configure_pack':
      return applyWorkspacePack(workspaceDir, args);

    case 'scope_list_industries': {
      const filter = typeof args.filter === 'string' ? args.filter : 'all';
      if (!['all', 'unscanned', 'unmapped', 'ready', 'local'].includes(filter)) {
        throw new Error(`Invalid filter "${filter}". Expected all, unscanned, unmapped, ready, or local.`);
      }
      return listWorkspaceIndustries(workspaceDir, filter as IndustryFilter, Boolean(args.include_dismissed));
    }

    case 'scope_add_industry': {
      if (typeof args.name !== 'string' || !args.name.trim()) {
        throw new Error('scope_add_industry requires a non-empty "name" string.');
      }
      const naics = Array.isArray(args.naics_codes)
        ? args.naics_codes.map(v => String(v))
        : typeof args.naics === 'string'
          ? args.naics
          : undefined;
      const categoryType =
        args.category_type === 'naics_sector' || args.category_type === 'custom_cross_naics' ? args.category_type : undefined;
      return addWorkspaceIndustry(workspaceDir, {
        name: args.name,
        naics,
        category_type: categoryType,
        description: typeof args.description === 'string' ? args.description : undefined,
      });
    }

    case 'scope_trigger_run': {
      const playbook = typeof args.playbook === 'string' ? args.playbook : '';
      if (!ALLOWED_TRIGGER_PLAYBOOKS.has(playbook)) {
        throw new Error(
          `Invalid playbook "${playbook}". Expected one of: ${[...ALLOWED_TRIGGER_PLAYBOOKS].join(', ')}.`,
        );
      }
      return triggerWorkspaceRun(workspaceDir, {
        playbook,
        industry: typeof args.industry === 'string' ? args.industry : undefined,
        text: typeof args.text === 'string' ? args.text : undefined,
        naics: typeof args.naics === 'string' ? args.naics : undefined,
        wait: typeof args.wait === 'boolean' ? args.wait : false,
        explicitWorkspaceOverride: explicitOverride,
      });
    }

    case 'scope_get_runs':
      return getWorkspaceRuns(workspaceDir, {
        id: typeof args.id === 'string' ? args.id : undefined,
        status: typeof args.status === 'string' ? args.status : undefined,
        limit: typeof args.limit === 'number' ? args.limit : undefined,
        explicitWorkspaceOverride: explicitOverride,
      });

    case 'scope_list_pursuits':
      return listWorkspacePursuits(workspaceDir, {
        status: typeof args.status === 'string' ? args.status : undefined,
        tier: typeof args.tier === 'number' ? args.tier : undefined,
        industry_id: typeof args.industry_id === 'string' ? args.industry_id : undefined,
        min_coverage: typeof args.min_coverage === 'number' ? args.min_coverage : undefined,
        limit: typeof args.limit === 'number' ? args.limit : undefined,
      });

    case 'scope_get_dossier': {
      const target =
        typeof args.target === 'string'
          ? args.target
          : typeof args.id === 'string'
            ? args.id
            : typeof args.company === 'string'
              ? args.company
              : '';
      if (!target.trim()) throw new Error('scope_get_dossier requires a non-empty "target" company ID, name, or domain.');
      return getWorkspaceDossier(workspaceDir, target);
    }

    case 'scope_today_briefing':
      return getTodayBriefing(workspaceDir);

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

export async function handleMcpRequest(
  message: Record<string, unknown>,
  options?: { workspaceDir?: string },
): Promise<Record<string, unknown> | null> {
  const hasId = Object.prototype.hasOwnProperty.call(message, 'id') && message.id !== undefined;
  const id = message.id ?? null;
  const method = typeof message.method === 'string' ? message.method : '';
  const params =
    message.params && typeof message.params === 'object' && !Array.isArray(message.params)
      ? (message.params as Record<string, unknown>)
      : {};

  if (method === 'notifications/initialized' || method.startsWith('notifications/') || !hasId) {
    return null;
  }

  if (method === 'initialize') {
    const requestedVersion = typeof params.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05';
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion) ? requestedVersion : '2024-11-05';
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: {
          name: 'opportunity-scope',
          version: '0.2.0',
        },
      },
    };
  }

  if (method === 'ping') {
    return {
      jsonrpc: '2.0',
      id,
      result: {},
    };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        tools: MCP_TOOLS,
      },
    };
  }

  if (method === 'tools/call') {
    const toolName = typeof params.name === 'string' ? params.name : '';
    const rawArgs =
      params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
        ? (params.arguments as Record<string, unknown>)
        : {};
    try {
      if (!toolName) throw new Error('Missing tool name in tools/call request');
      const result = await executeMcpTool(toolName, rawArgs, options);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        },
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ error: errorMessage }, null, 2) }],
          isError: true,
        },
      };
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: {
      code: -32601,
      message: `Method not found: ${method}`,
    },
  };
}

type FramingMode = 'newline' | 'content-length';

function writeMcpResponse(response: Record<string, unknown>, framing: FramingMode): void {
  const json = JSON.stringify(response);
  if (framing === 'content-length') {
    process.stdout.write(`Content-Length: ${Buffer.byteLength(json, 'utf8')}\r\n\r\n${json}`);
  } else {
    process.stdout.write(`${json}\n`);
  }
}

export async function startMcpStdioServer(): Promise<void> {
  let buffer = Buffer.alloc(0);
  const dispatch = async (rawJson: string, framing: FramingMode) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      writeMcpResponse(
        {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' },
        },
        framing,
      );
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      writeMcpResponse(
        {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: 'Invalid Request' },
        },
        framing,
      );
      return;
    }
    const response = await handleMcpRequest(parsed as Record<string, unknown>);
    if (response) writeMcpResponse(response, framing);
  };

  for await (const chunk of Bun.stdin.stream()) {
    buffer = Buffer.concat([buffer, Buffer.from(chunk)]);
    while (buffer.length > 0) {
      // Trim leading CR/LF whitespace between frames
      let leading = 0;
      while (leading < buffer.length && (buffer[leading] === 0x0d || buffer[leading] === 0x0a)) {
        leading++;
      }
      if (leading > 0) {
        buffer = buffer.subarray(leading);
        if (buffer.length === 0) break;
      }

      const preview = buffer.subarray(0, Math.min(buffer.length, 64)).toString('ascii');
      if (/^content-length:/i.test(preview)) {
        const crlfSep = buffer.indexOf('\r\n\r\n');
        const lfSep = buffer.indexOf('\n\n');
        const sepIdx = crlfSep !== -1 && (lfSep === -1 || crlfSep < lfSep) ? crlfSep : lfSep;
        const sepLen = sepIdx === crlfSep ? 4 : 2;
        if (sepIdx === -1) break;

        const headerText = buffer.subarray(0, sepIdx).toString('ascii');
        const match = headerText.match(/content-length:\s*(\d+)/i);
        if (!match?.[1]) {
          buffer = buffer.subarray(sepIdx + sepLen);
          continue;
        }
        const contentLength = Number(match[1]);
        const bodyStart = sepIdx + sepLen;
        if (buffer.length < bodyStart + contentLength) break;

        const body = buffer.subarray(bodyStart, bodyStart + contentLength).toString('utf8');
        buffer = buffer.subarray(bodyStart + contentLength);
        await dispatch(body, 'content-length');
      } else {
        const newlineIdx = buffer.indexOf(0x0a);
        if (newlineIdx === -1) break;
        const line = buffer.subarray(0, newlineIdx).toString('utf8').trim();
        buffer = buffer.subarray(newlineIdx + 1);
        if (!line) continue;
        await dispatch(line, 'newline');
      }
    }
  }
}

if (import.meta.main) {
  await startMcpStdioServer();
}
