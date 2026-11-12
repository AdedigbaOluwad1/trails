import { callTool, type GatewayDeps } from '../gateway/run';
import { resolveCaseTools } from '../agent/gatewayRuntime';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { getConnectionByName } from '../db/repos/connections';
import { listTools } from '../db/repos/tools';
import { HttpError } from '../errors';
import { toolDefinitionSchema } from '../schemas/tools';
import type { z } from '@hono/zod-openapi';

type ToolDefinition = z.infer<typeof toolDefinitionSchema>;
type Field = ToolDefinition['response']['fields'][number];
type Mask = NonNullable<Field['mask']>;

export interface CurlImportDeps extends GatewayDeps {
  db: Db;
  scope: Scope;
}

const MAX_FIELDS = 40;
const MAX_DEPTH = 4;

function tokenize(command: string): string[] {
  const tokens: string[] = [];
  const pattern = /'([^']*)'|"((?:\\.|[^"\\])*)"|(\S+)/g;
  const text = command.replace(/\\\r?\n/g, ' ');
  for (const match of text.matchAll(pattern)) {
    tokens.push(match[1] ?? match[2]?.replace(/\\(.)/g, '$1') ?? match[3] ?? '');
  }
  return tokens;
}

export function parseCurl(command: string) {
  const tokens = tokenize(command);
  if (tokens[0]?.toLowerCase() !== 'curl') {
    throw new HttpError(400, 'invalid_curl', 'The command must start with curl.');
  }
  const warnings: string[] = [];
  let method = 'GET';
  let url: string | null = null;
  for (let i = 1; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token === '-X' || token === '--request') {
      method = (tokens[++i] ?? '').toUpperCase();
    } else if (token === '-H' || token === '--header') {
      i++;
      warnings.push('Headers are not copied. Credentials come from the connection.');
    } else if (['-d', '--data', '--data-raw', '--data-binary', '-F', '--form'].includes(token)) {
      i++;
      method = method === 'GET' ? 'POST' : method;
    } else if (token === '-G' || token === '--get') {
      method = 'GET';
    } else if (/^https?:\/\//i.test(token)) {
      url = token;
    }
  }
  if (!url) throw new HttpError(400, 'invalid_curl', 'No URL was found in the command.');
  if (method !== 'GET') {
    throw new HttpError(400, 'unsupported_method', 'Only GET calls can become tools.');
  }
  return { url: new URL(url), warnings: [...new Set(warnings)] };
}

function humanise(key: string) {
  const text = key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function maskFor(key: string): { mask: Mask; reason: string } | null {
  const k = key.toLowerCase();
  if (/e-?mail/.test(k)) return { mask: 'email', reason: 'The name looks like an email address.' };
  if (/phone|msisdn|mobile/.test(k))
    return { mask: 'phone', reason: 'The name looks like a phone number.' };
  if (/account|acct|iban|card|pan/.test(k)) {
    return { mask: 'last4', reason: 'The name looks like an account or card number.' };
  }
  if (/(^|_)(name|first_name|last_name|holder)$/.test(k)) {
    return { mask: 'name', reason: 'The name looks like a person.' };
  }
  return null;
}

function kindOf(value: unknown, key: string): Field['kind'] {
  if (typeof value === 'boolean') return 'boolean';
  if (value === null) {
    if (/(_at|time|date)$/i.test(key)) return 'timestamp';
    if (/(^|_)(id|ref|reference)$/i.test(key)) return 'identifier';
    return 'text';
  }
  if (typeof value === 'number')
    return /amount|price|fee|balance/i.test(key) ? 'money_minor' : 'number';
  if (typeof value === 'string' && /(_at|time|date)$/i.test(key)) return 'timestamp';
  if (typeof value === 'string' && /(^|_)(id|ref|reference)$/i.test(key)) return 'identifier';
  return 'text';
}

export function inferFields(body: unknown) {
  const fields: Field[] = [];
  const masks: { path: string; mask: Mask; reason: string }[] = [];
  const walk = (value: unknown, path: string, depth: number) => {
    if (fields.length >= MAX_FIELDS) return;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      if (depth >= MAX_DEPTH) return;
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        if (!/^[A-Za-z0-9_]+$/.test(key)) continue;
        walk(child, path ? `${path}.${key}` : key, depth + 1);
      }
      return;
    }
    if (Array.isArray(value)) {
      if (depth < MAX_DEPTH && path !== '' && value.length > 0)
        walk(value[0], `${path}[0]`, depth + 1);
      return;
    }
    if (value === undefined || path === '') return;
    const key =
      path
        .split('.')
        .pop()
        ?.replace(/\[\d+\]$/, '') ?? path;
    const mask = maskFor(key);
    const field: Field = {
      path,
      meaning: humanise(key),
      kind: kindOf(value, key),
      ...(mask ? { mask: mask.mask } : {}),
    };
    fields.push(field);
    if (mask) masks.push({ path, mask: mask.mask, reason: mask.reason });
  };
  walk(body, '', 0);
  return { fields, masks };
}

export async function importFromCurl(
  deps: CurlImportDeps,
  input: {
    curl: string;
    connection: string;
    sample_input: Record<string, string | number | boolean>;
  },
) {
  const { url, warnings } = parseCurl(input.curl);
  const connection = await getConnectionByName(deps.db, deps.scope, input.connection);
  if (!connection) throw new HttpError(404, 'not_found', 'That connection does not exist.');
  const base = new URL(connection.baseUrl);
  if (url.host !== base.host) {
    throw new HttpError(400, 'host_mismatch', 'The URL is not on the connection host.');
  }
  const basePath = base.pathname.replace(/\/+$/, '');
  if (!url.pathname.startsWith(basePath)) {
    throw new HttpError(400, 'host_mismatch', 'The URL is outside the connection base path.');
  }

  const samples = Object.entries(input.sample_input);
  const inputs: ToolDefinition['inputs'] = {};
  const claim = (name: string, value: string | number | boolean) => {
    inputs[name] =
      typeof value === 'string'
        ? { type: 'string', pattern: '[A-Za-z0-9_.-]+', max_length: 120 }
        : typeof value === 'boolean'
          ? { type: 'boolean' }
          : { type: Number.isInteger(value) ? 'integer' : 'number' };
  };

  const segments = url.pathname
    .slice(basePath.length)
    .split('/')
    .map((segment) => {
      const decoded = decodeURIComponent(segment);
      const hit = samples.find(([, value]) => String(value) === decoded);
      if (!hit) return segment;
      claim(hit[0], hit[1]);
      return `{${hit[0]}}`;
    });
  const path = segments.join('/') || '/';

  const query: NonNullable<ToolDefinition['request']['query']> = {};
  for (const [name, value] of url.searchParams) {
    if (!/^[A-Za-z0-9_.-]{1,40}$/.test(name)) continue;
    const hit = samples.find(([, sample]) => String(sample) === value);
    if (hit) {
      claim(hit[0], hit[1]);
      query[name] = { input: hit[0] };
    } else {
      query[name] = { const: value };
    }
  }

  const last =
    path
      .split('/')
      .filter((s) => s && !s.startsWith('{'))
      .pop() ?? 'lookup';
  const name = `get_${
    last
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'lookup'
  }`;
  const draft: ToolDefinition = {
    name,
    description: `Reads ${path} from ${input.connection}.`,
    connection: input.connection,
    request: { method: 'GET', path, ...(Object.keys(query).length ? { query } : {}) },
    inputs,
    response: {
      example: {},
      fields: [{ path: 'status', meaning: 'Placeholder until a sample is read' }],
      max_bytes: 65_536,
      cache_seconds: 0,
    },
    limits: { timeout_ms: 8000, per_minute: 60 },
  };

  const sample = await sampleResponse(deps, draft, input.sample_input);
  if (sample.error) warnings.push(`The sample call failed: ${sample.error}.`);
  let masks: { path: string; mask: Mask; reason: string }[] = [];
  if (sample.body !== null && typeof sample.body === 'object') {
    const inferred = inferFields(sample.body);
    if (inferred.fields.length > 0) {
      draft.response.fields = inferred.fields;
      masks = inferred.masks;
    }
    draft.response.example = sample.body as Record<string, unknown>;
  } else if (!sample.error) {
    warnings.push('The sample response was not JSON, so no fields were inferred.');
  }
  if (Object.keys(inputs).length > 0) {
    draft.health = { probe_input: input.sample_input, interval_seconds: 300 };
  }
  return { draft: toolDefinitionSchema.parse(draft), suggested_masks: masks, warnings };
}

async function sampleResponse(
  deps: CurlImportDeps,
  draft: ToolDefinition,
  sample: Record<string, string | number | boolean>,
) {
  const connection = await getConnectionByName(deps.db, deps.scope, draft.connection);
  if (!connection) return { body: null, error: 'connection_missing' };
  const fabricated = {
    tool: {
      id: 'tol_draft',
      name: draft.name,
      status: 'active',
      workspaceId: deps.scope.workspaceId,
    },
    version: {
      id: 'tv_draft',
      definitionJson: JSON.stringify({
        ...draft,
        response: { ...draft.response, example: draft.response.example },
      }),
      definitionHash: 'draft',
    },
    connection,
    modelArguments: Object.fromEntries(
      Object.entries(sample).filter(([key]) => key in draft.inputs),
    ),
    facts: {},
  };
  const record = await callTool(deps, fabricated as never);
  if (!record.ok) return { body: null, error: record.error?.code ?? 'failed' };
  return { body: record.output, error: null };
}

export async function testTool(
  deps: CurlImportDeps,
  toolId: string,
  input: Record<string, string | number | boolean>,
  sampleCase: Record<string, string | number | boolean> = {},
) {
  const tool = (await listTools(deps.db, deps.scope)).find((t) => t.id === toolId);
  if (!tool) throw new HttpError(404, 'not_found', 'That tool does not exist.');
  const { resolved } = await resolveCaseTools(deps.db, deps.scope, [tool.name]);
  const target = resolved[0];
  if (!target) throw new HttpError(404, 'not_found', 'That tool has no published version.');
  const record = await callTool(deps, {
    tool: target.tool,
    version: target.version,
    connection: target.connection,
    modelArguments: input,
    facts: sampleCase,
  });
  if (record.error?.code === 'rate_limited') {
    throw new HttpError(
      429,
      'rate_limited',
      'This tool is being called too often. Try again shortly.',
    );
  }
  return {
    ok: record.ok,
    status: record.status,
    latency_ms: record.latency_ms,
    bytes: record.bytes,
    masked_response: record.output,
    drift: record.drift.map((d) => ({ path: d.path, problem: d.problem })),
    error: record.error?.message ?? null,
  };
}
