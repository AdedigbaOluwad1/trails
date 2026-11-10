import { canonicalJson, sha256Hex } from '../agent/audit';
import { untrusted } from '../agent/tools/mask';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import type { ConnectionRow } from '../db/repos/connections';
import type { ToolRow, ToolVersionRow } from '../db/repos/tools';
import { HttpError } from '../errors';
import { toolDefinitionSchema } from '../schemas/tools';
import { credentialHeaders } from '../security/credentials';
import { checkEgress, EgressError } from '../security/egress';
import { readCredential } from '../services/connections';
import { InputError, resolveInputs, type CaseFacts, type ToolDefinitionData } from './inputs';
import { buildRequest, RequestBuildError } from './request';
import { shapeResponse, type Drift } from './shape';

export type GatewayErrorCode =
  | 'tool_unavailable'
  | 'invalid_input'
  | 'host_refused'
  | 'credential_unavailable'
  | 'rate_limited'
  | 'circuit_open'
  | 'timeout'
  | 'network_error'
  | 'redirect_refused'
  | 'upstream_rejected'
  | 'not_found'
  | 'upstream_error'
  | 'response_too_large'
  | 'invalid_response';

export interface GatewayDeps {
  db: Db;
  scope: Scope;
  masterKey: string | undefined;
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  breakers?: BreakerStore;
}

export interface ToolCallRecord {
  ok: boolean;
  tool_name: string;
  tool_id: string;
  tool_version_id: string;
  definition_hash: string;
  input_hash: string;
  output_hash: string | null;
  status: number | null;
  attempts: number;
  latency_ms: number;
  bytes: number;
  output: Record<string, unknown> | null;
  drift: Drift[];
  error: { code: GatewayErrorCode; message: string } | null;
  model_text: string;
}

interface BreakerState {
  failures: number;
  openUntil: number;
  window: number[];
}

export type BreakerStore = Map<string, BreakerState>;

const defaultBreakers: BreakerStore = new Map();
const RETRY_DELAYS_MS = [250, 750];
const FAILURES_TO_OPEN = 5;
const OPEN_FOR_MS = 30_000;
const encoder = new TextEncoder();

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function parseHosts(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((h): h is string => typeof h === 'string') : [];
  } catch {
    return [];
  }
}

class BodyTooLarge extends Error {}

async function readCapped(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel();
    throw new BodyTooLarge();
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new BodyTooLarge();
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

function failureCodeForStatus(status: number): GatewayErrorCode {
  if (status === 401 || status === 403) return 'upstream_rejected';
  if (status === 404) return 'not_found';
  return 'upstream_error';
}

const MESSAGES: Record<GatewayErrorCode, string> = {
  tool_unavailable: 'This tool is not available.',
  invalid_input: 'The arguments were not accepted.',
  host_refused: 'The tool address is not allowed.',
  credential_unavailable: 'The tool credential could not be used.',
  rate_limited: 'This tool was called too often. Try again later.',
  circuit_open: 'This tool is failing and has been paused. Do not rely on it.',
  timeout: 'The system did not answer in time.',
  network_error: 'The system could not be reached.',
  redirect_refused: 'The system tried to redirect the request.',
  upstream_rejected: 'The system rejected the request.',
  not_found: 'The system has no record for this request.',
  upstream_error: 'The system returned an error.',
  response_too_large: 'The response was larger than this tool allows.',
  invalid_response: 'The response could not be read.',
};

export interface CallToolInput {
  tool: ToolRow;
  version: ToolVersionRow;
  connection: ConnectionRow;
  modelArguments: Record<string, unknown>;
  facts: CaseFacts;
}

export async function callTool(deps: GatewayDeps, input: CallToolInput): Promise<ToolCallRecord> {
  const { tool, version, connection } = input;
  const now = deps.now ?? Date.now;
  const started = now();
  const breakers = deps.breakers ?? defaultBreakers;
  const breakerKey = `${deps.scope.workspaceId}:${tool.id}`;

  let inputHash = '';
  let attempts = 0;

  const finish = (
    partial: Partial<ToolCallRecord> & { error?: ToolCallRecord['error'] },
  ): ToolCallRecord => {
    const error = partial.error ?? null;
    const output = partial.output ?? null;
    const drift = partial.drift ?? [];
    const modelText = error
      ? (untrusted(JSON.stringify({ ok: false, error: error.code, message: error.message })) ?? '')
      : (untrusted(
          JSON.stringify({ ok: true, data: output, ...(drift.length ? { drift } : {}) }),
        ) ?? '');
    return {
      ok: error === null,
      tool_name: tool.name,
      tool_id: tool.id,
      tool_version_id: version.id,
      definition_hash: version.definitionHash,
      input_hash: inputHash,
      output_hash: null,
      status: null,
      attempts,
      latency_ms: Math.max(0, now() - started),
      bytes: 0,
      output,
      drift,
      error,
      model_text: modelText,
      ...partial,
    };
  };
  const fail = (code: GatewayErrorCode, extra: Partial<ToolCallRecord> = {}) =>
    finish({ ...extra, error: { code, message: MESSAGES[code] } });

  if (tool.status !== 'active') return fail('tool_unavailable');

  let definition: ToolDefinitionData;
  try {
    definition = toolDefinitionSchema.parse(JSON.parse(version.definitionJson));
  } catch {
    return fail('tool_unavailable');
  }
  if (definition.connection !== connection.name) return fail('tool_unavailable');

  let resolved;
  try {
    resolved = resolveInputs(definition, input.modelArguments, input.facts);
  } catch (error) {
    if (error instanceof InputError) {
      inputHash = await sha256Hex(canonicalJson(input.modelArguments));
      return finish({ error: { code: 'invalid_input', message: error.message } });
    }
    throw error;
  }
  inputHash = await sha256Hex(canonicalJson(resolved));

  let url: URL;
  try {
    url = buildRequest(connection.baseUrl, definition, resolved, input.facts).url;
    url = checkEgress(url.toString(), parseHosts(connection.allowedHostsJson));
  } catch (error) {
    if (error instanceof EgressError || error instanceof RequestBuildError) {
      return fail('host_refused');
    }
    if (error instanceof InputError) {
      return finish({ error: { code: 'invalid_input', message: error.message } });
    }
    throw error;
  }

  const state = breakers.get(breakerKey) ?? { failures: 0, openUntil: 0, window: [] };
  breakers.set(breakerKey, state);
  const clock = now();
  if (state.openUntil > clock) return fail('circuit_open');
  state.window = state.window.filter((t) => clock - t < 60_000);
  if (state.window.length >= definition.limits.per_minute) return fail('rate_limited');
  state.window.push(clock);

  let secret: string | null;
  try {
    secret = await readCredential(
      { db: deps.db, scope: deps.scope, masterKey: deps.masterKey },
      connection,
    );
  } catch (error) {
    if (error instanceof HttpError) return fail('credential_unavailable');
    throw error;
  }
  const headers = {
    accept: 'application/json',
    ...credentialHeaders(connection.authType, secret, connection.authHeaderName),
  };

  const recordFailure = () => {
    state.failures += 1;
    if (state.failures >= FAILURES_TO_OPEN) {
      state.openUntil = now() + OPEN_FOR_MS;
      state.failures = 0;
    }
  };
  const sleep = deps.sleep ?? defaultSleep;
  const doFetch = deps.fetch ?? fetch;

  let lastFailure: { code: GatewayErrorCode; status: number | null } = {
    code: 'network_error',
    status: null,
  };
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) await sleep(RETRY_DELAYS_MS[attempt - 1] ?? 0);
    attempts = attempt + 1;
    let response: Response;
    try {
      response = await doFetch(url, {
        method: 'GET',
        redirect: 'manual',
        headers,
        signal: AbortSignal.timeout(definition.limits.timeout_ms),
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      lastFailure = { code: timedOut ? 'timeout' : 'network_error', status: null };
      continue;
    }

    const status = response.status;
    if (status >= 300 && status < 400) {
      await response.body?.cancel();
      recordFailure();
      return fail('redirect_refused', { status });
    }
    if (status === 429 || status >= 500) {
      await response.body?.cancel();
      lastFailure = { code: 'upstream_error', status };
      continue;
    }
    if (status < 200 || status >= 300) {
      await response.body?.cancel();
      if (status !== 404) recordFailure();
      return fail(failureCodeForStatus(status), { status });
    }

    let text: string;
    try {
      text = await readCapped(response, definition.response.max_bytes);
    } catch (error) {
      if (error instanceof BodyTooLarge) return fail('response_too_large', { status });
      lastFailure = { code: 'network_error', status };
      continue;
    }
    const outputHash = await sha256Hex(text);
    const bytes = encoder.encode(text).length;
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      recordFailure();
      return fail('invalid_response', { status, output_hash: outputHash, bytes });
    }
    state.failures = 0;
    const shaped = shapeResponse(definition.response.fields, body);
    return finish({
      status,
      output_hash: outputHash,
      bytes,
      output: shaped.output,
      drift: shaped.drift,
    });
  }

  recordFailure();
  return fail(lastFailure.code, { status: lastFailure.status });
}
