import { ApiError } from '~/api/errors';
import type {
  Action,
  CaseTypeDefinition,
  Permission,
  PlatformHealth,
  PlatformMetrics,
  Role,
  RuleSet,
  Session,
  SimulationResult,
  SimulationRow,
  Tenant,
  ToolDefinition,
  VerifyResult,
} from '~/api/generated/model';
import { getDevUser } from '~/lib/session';
import { MOCK_ROLE_PERMISSIONS, roleForIdentity } from './roles';
import * as seed from './seed';

type Json = Record<string, unknown>;
interface Ctx {
  params: Record<string, string>;
  query: URLSearchParams;
  body: Json;
  role: Role;
  email: string;
}
interface Route {
  method: string;
  pattern: RegExp;
  permission: Permission | 'any';
  plane?: 'platform' | 'workspace';
  run: (ctx: Ctx) => unknown;
}

const LATENCY_MS = 180;
export const BREAK_FLAG = 'trails-mock-ledger-break';

const store = {
  tools: structuredClone(seed.TOOLS),
  connections: structuredClone(seed.CONNECTIONS),
  caseTypeVersions: structuredClone(seed.CASE_TYPE_VERSIONS),
  actions: structuredClone(seed.ACTIONS),
  safety: structuredClone(seed.SAFETY),
  apiKeys: structuredClone(seed.API_KEYS),
  webhooks: structuredClone(seed.WEBHOOKS),
  breakGlass: structuredClone(seed.BREAK_GLASS),
  tenants: structuredClone(seed.TENANTS),
  modelProfile: 'onprem',
  team: [
    {
      id: 'stf_1',
      staff_id: '100482',
      name: 'Amaka Obi',
      email: 'admin@acme.test',
      role: 'admin',
      status: 'active',
      invited_by: null,
      created_at: seed.NOW - 40 * 86_400_000,
      last_sign_in_at: seed.NOW - 3_600_000,
    },
    {
      id: 'stf_2',
      staff_id: '100731',
      name: 'Tunde Bello',
      email: 'analyst@acme.test',
      role: 'analyst',
      status: 'active',
      invited_by: 'stf_1',
      created_at: seed.NOW - 30 * 86_400_000,
      last_sign_in_at: seed.NOW - 7_200_000,
    },
    {
      id: 'stf_3',
      staff_id: '100905',
      name: 'Zainab Musa',
      email: 'support@acme.test',
      role: 'viewer',
      status: 'active',
      invited_by: 'stf_1',
      created_at: seed.NOW - 20 * 86_400_000,
      last_sign_in_at: null,
    },
  ] as Json[],
  counter: 100,
};

function id(prefix: string) {
  store.counter += 1;
  return `${prefix}_${store.counter}`;
}

function fail(status: number, code: string, message: string): never {
  throw new ApiError(status, code, message);
}

function items<T>(list: T[]) {
  return { items: list };
}

function page<T>(list: T[], query: URLSearchParams) {
  const size = Number(query.get('page_size') ?? 25);
  const current = Number(query.get('page') ?? 1);
  return {
    items: list.slice((current - 1) * size, current * size),
    total: list.length,
    page: current,
    pageSize: size,
  };
}

function findTool(toolId: string) {
  return store.tools.find((t) => t.id === toolId) ?? fail(404, 'not_found', 'Tool not found.');
}

function toolSummary(t: (typeof store.tools)[number]) {
  const current = t.versions[t.versions.length - 1]!;
  return {
    id: t.id,
    name: current.definition.name,
    description: current.definition.description,
    connection: current.definition.connection,
    status: t.status,
    current_version: current.version,
    current_version_id: current.id,
    health: t.health,
    updated_at: current.created_at,
  };
}

function toolDetail(t: (typeof store.tools)[number]) {
  const current = t.versions[t.versions.length - 1]!;
  return {
    id: t.id,
    name: current.definition.name,
    status: t.status,
    current,
    versions: t.versions.map((v) => ({
      id: v.id,
      version: v.version,
      created_by: v.created_by,
      created_at: v.created_at,
    })),
    health: t.health,
    recent_checks: t.checks,
  };
}

function newVersion(def: ToolDefinition, version: number, tool: string, email: string) {
  return {
    id: `${tool}_v${version}`,
    version,
    definition: def,
    definition_hash: seed.hex(JSON.stringify(def)),
    created_by: email,
    created_at: Date.now(),
  };
}

function publicConnection(c: (typeof store.connections)[number]) {
  return c;
}

function evaluate(expr: Json, facts: Record<string, number>): boolean {
  if (Array.isArray(expr.all)) return (expr.all as Json[]).every((e) => evaluate(e, facts));
  if (Array.isArray(expr.any)) return (expr.any as Json[]).some((e) => evaluate(e, facts));
  if (expr.not) return !evaluate(expr.not as Json, facts);
  const value = facts[String(expr.fact)];
  if (value === undefined) return false;
  if ('eq' in expr) return value === expr.eq;
  if ('neq' in expr) return value !== expr.neq;
  if ('gt' in expr) return value > Number(expr.gt);
  if ('gte' in expr) return value >= Number(expr.gte);
  if ('lt' in expr) return value < Number(expr.lt);
  if ('lte' in expr) return value <= Number(expr.lte);
  if (Array.isArray(expr.in)) return (expr.in as unknown[]).includes(value);
  return false;
}

function dispositionFor(rules: RuleSet, facts: Record<string, number>) {
  const hit = rules.rules.find((r) => evaluate(r.when as Json, facts));
  return hit ? hit.then : rules.default;
}

function simulate(def: CaseTypeDefinition, draft: RuleSet): SimulationResult {
  const base: RuleSet = {
    rules: def.rules ?? [],
    default: def.default ?? { disposition: 'needs_review', reason: 'no_rule_matched' },
  };
  const rows: SimulationRow[] = seed.CASES.filter((c) => c.outcome !== null).map((c) => {
    const facts = {
      'case.amount_minor': c.amount_minor ?? 0,
      'decision.confidence': c.confidence ?? 0,
    };
    const before = dispositionFor(base, facts);
    const after = dispositionFor(draft, facts);
    return {
      investigation_id: `inv_${c.id}`,
      case_id: c.id,
      before,
      after,
      flipped: before.disposition !== after.disposition,
    };
  });
  const count = (key: 'before' | 'after', d: string) =>
    rows.filter((r) => r[key].disposition === d).length;
  return {
    considered: rows.length,
    compared: rows.length,
    skipped: 0,
    limit: 100,
    flipped: rows.filter((r) => r.flipped).length,
    to_auto_resolve: rows.filter((r) => r.flipped && r.after.disposition === 'auto_resolve').length,
    to_needs_review: rows.filter((r) => r.flipped && r.after.disposition === 'needs_review').length,
    by_disposition: (['auto_resolve', 'needs_review'] as const).map((d) => ({
      disposition: d,
      before: count('before', d),
      after: count('after', d),
    })),
    rows,
  };
}

function ledgerBroken() {
  try {
    return window.localStorage.getItem(BREAK_FLAG) === '1';
  } catch {
    return false;
  }
}

function verify(): VerifyResult {
  const broken = ledgerBroken();
  return {
    ok: !broken,
    verified_at: Date.now(),
    from_ws_seq: 1,
    to_ws_seq: 420,
    entries_checked: broken ? 388 : 420,
    blocks_checked: 42,
    anchors_checked: 41,
    first_break: broken
      ? {
          ws_seq: 388,
          case_id: 'cas_1003',
          entry_id: 'led_388',
          reason: 'entry_hash_mismatch',
          detail: 'The stored hash of entry 388 does not match its recomputed hash.',
        }
      : null,
  };
}

function health(): PlatformHealth {
  return {
    generated_at: Date.now(),
    queue_depth: 14,
    queue_oldest_age_seconds: 92,
    error_counts: { last_hour: 3, last_day: 41 },
    error_rate: 0.011,
    latency_ms: { p50: 820, p95: 3100, p99: 6400 },
    tool_health: { unknown: 2, green: 41, amber: 6, red: 2 },
    active_workspaces: store.tenants.filter((t) => t.status === 'active').length,
    suspended_workspaces: store.tenants.filter((t) => t.status === 'suspended').length,
  };
}

function platformMetrics(days: number): PlatformMetrics {
  const daily = Array.from({ length: days }, (_, i) => {
    const date = new Date(Date.now() - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    return {
      date,
      cases_opened: 40 + ((i * 13) % 35),
      investigations: 55 + ((i * 17) % 40),
      tokens: 210_000 + ((i * 9100) % 90_000),
      errors: (i * 7) % 9,
    };
  });
  return {
    days,
    daily,
    totals: {
      cases_opened: daily.reduce((s, d) => s + d.cases_opened, 0),
      investigations: daily.reduce((s, d) => s + d.investigations, 0),
      tokens: daily.reduce((s, d) => s + d.tokens, 0),
      cost_minor: daily.length * 1850,
    },
    latency_ms: { p50: 820, p95: 3100, p99: 6400 },
  };
}

function decide(action: Action, state: Action['state'], actor: string, reason: string | null) {
  action.state = state;
  action.updated_at = Date.now();
  action.events.push({
    id: id('evt'),
    seq: action.events.length + 1,
    state,
    actor,
    reason,
    payload_hash: action.payload_hash,
    ledger_entry_id: null,
    created_at: Date.now(),
  });
  return action;
}

function findAction(actionId: string) {
  return store.actions.find((a) => a.id === actionId) ?? fail(404, 'not_found', 'No such action.');
}

type SafetyKey = 'auto_resolve_enabled' | 'auto_execute_enabled';

const routes: Route[] = [
  {
    method: 'POST',
    pattern: /^\/auth\/mfa\/setup$/,
    permission: 'any',
    run: () => ({ secret: 'JBSWY3DPEHPK3PXP', otpauth_url: 'otpauth://totp/trails:mock' }),
  },
  {
    method: 'POST',
    pattern: /^\/auth\/mfa\/verify$/,
    permission: 'any',
    run: () => ({ recovery_codes: null, recovery_remaining: 10 }),
  },
  {
    method: 'POST',
    pattern: /^\/auth\/mfa\/recovery-codes$/,
    permission: 'any',
    run: () => ({
      recovery_codes: [
        'ABCDE-FGHJK',
        'LMNPQ-RSTUV',
        'WXYZ2-34567',
        'BCDFG-HJKLM',
        'NPQRS-TVWXY',
        'Z2345-6789A',
        'CDEFG-HJKMN',
        'PQRST-UVWXY',
        'Z3456-789AB',
        'DEFGH-JKMNP',
      ],
      recovery_remaining: 10,
    }),
  },
  {
    method: 'POST',
    pattern: /^\/auth\/password$/,
    permission: 'any',
    run: () => undefined,
  },
  {
    method: 'POST',
    pattern: /^\/team\/(?<id>[^/]+)\/password-reset$/,
    permission: 'members.manage',
    plane: 'workspace',
    run: ({ params }) => {
      const member = store.team.find((m) => m.id === params.id);
      if (!member) fail(404, 'not_found', 'That person is not on the team.');
      return { email: member.email, name: member.name, one_time_password: 'mock-pass-word-0000' };
    },
  },
  {
    method: 'POST',
    pattern: /^\/team\/(?<id>[^/]+)\/mfa-reset$/,
    permission: 'members.manage',
    plane: 'workspace',
    run: ({ params }) => {
      const member = store.team.find((m) => m.id === params.id);
      if (!member) fail(404, 'not_found', 'That person is not on the team.');
      return { email: member.email, name: member.name };
    },
  },
  {
    method: 'POST',
    pattern: /^\/platform\/tenants\/(?<id>[^/]+)\/admin-mfa-reset$/,
    permission: 'platform.tenants.manage',
    plane: 'platform',
    run: ({ body }) => ({ email: String(body.email), name: 'Workspace admin' }),
  },
  {
    method: 'POST',
    pattern: /^\/platform\/tenants\/(?<id>[^/]+)\/admin-password-reset$/,
    permission: 'platform.tenants.manage',
    plane: 'platform',
    run: ({ body }) => ({
      email: String(body.email),
      name: 'Workspace admin',
      one_time_password: 'mock-pass-word-0000',
    }),
  },
  {
    method: 'POST',
    pattern: /^\/auth\/login$/,
    permission: 'any',
    run: ({ email }) => ({
      email,
      name: 'Platform admin',
      expires_at: Date.now() + 43_200_000,
      mfa: 'none',
    }),
  },
  {
    method: 'POST',
    pattern: /^\/auth\/logout$/,
    permission: 'any',
    run: () => undefined,
  },
  {
    method: 'GET',
    pattern: /^\/session$/,
    permission: 'any',
    run: ({ role, email }): Session => {
      const who = roleForIdentity(email);
      const platform = role === 'platform_operator';
      return {
        plane: platform ? 'platform' : 'workspace',
        user: { id: `usr_${role}`, name: who.name, email, role },
        workspace: platform
          ? null
          : {
              id: 'ws_demo',
              name: 'Acme Bank',
              status: 'active',
              shadow_mode: store.safety.shadow_mode,
              auto_resolve_enabled: store.safety.auto_resolve_enabled,
              auto_execute_enabled: store.safety.auto_execute_enabled,
            },
        permissions: MOCK_ROLE_PERMISSIONS[role],
        mfa_verified: true,
        mfa_enrolled: true,
        must_change_password: false,
        expires_at: Date.now() + (platform ? 3_600_000 : 8 * 3_600_000),
        deployment_mode: 'hosted',
      };
    },
  },
  {
    method: 'GET',
    pattern: /^\/metrics\/workspace$/,
    permission: 'workspace.metrics.view',
    plane: 'workspace',
    run: () => ({
      cases_opened: 128,
      investigations: 141,
      tokens: 640_000,
      auto_resolve_rate: 0.34,
      tool_health: { unknown: 0, green: 2, amber: 1, red: 1 },
      deadlines_at_risk: 3,
    }),
  },
  {
    method: 'GET',
    pattern: /^\/tools$/,
    permission: 'tools.manage',
    plane: 'workspace',
    run: () => items(store.tools.map(toolSummary)),
  },
  {
    method: 'POST',
    pattern: /^\/tools$/,
    permission: 'tools.manage',
    plane: 'workspace',
    run: ({ body, email }) => {
      const def = body.definition as ToolDefinition;
      if (store.tools.some((t) => t.versions[0]?.definition.name === def.name)) {
        fail(409, 'conflict', 'A tool with this name already exists.');
      }
      const toolId = id('tool');
      const record = {
        id: toolId,
        status: 'active' as const,
        health: {
          state: 'unknown' as const,
          latency_ms: null,
          last_checked_at: null,
          consecutive_failures: 0,
          consecutive_passes: 0,
          drift: false,
          drift_detail: null,
        },
        checks: [],
        versions: [newVersion(def, 1, toolId, email)],
      };
      store.tools.push(record);
      return toolDetail(record);
    },
  },
  {
    method: 'POST',
    pattern: /^\/tools\/import-curl$/,
    permission: 'tools.manage',
    plane: 'workspace',
    run: ({ body }) => {
      const curl = String(body.curl);
      const url = /https?:\/\/[^\s'"]+/.exec(curl);
      if (!url) fail(422, 'validation_error', 'No URL found in the curl command.');
      const path = new URL(url[0]).pathname || '/';
      return {
        draft: {
          name: 'imported_tool',
          description: 'Imported from a curl command. Review before saving.',
          connection: String(body.connection),
          request: { method: 'GET', path },
          inputs: {},
          response: {
            example: { data: { status: 'ok' } },
            fields: [{ path: 'data.status', meaning: 'Status' }],
            max_bytes: 65536,
            cache_seconds: 0,
          },
          limits: { timeout_ms: 8000, per_minute: 60 },
        },
        suggested_masks: [],
        warnings: ['Only GET requests can become tools.'],
      };
    },
  },
  {
    method: 'GET',
    pattern: /^\/tools\/(?<id>[^/]+)$/,
    permission: 'tools.manage',
    plane: 'workspace',
    run: ({ params }) => toolDetail(findTool(params.id!)),
  },
  {
    method: 'POST',
    pattern: /^\/tools\/(?<id>[^/]+)\/versions$/,
    permission: 'tools.manage',
    plane: 'workspace',
    run: ({ params, body, email }) => {
      const tool = findTool(params.id!);
      const next = tool.versions.length + 1;
      tool.versions.push(newVersion(body.definition as ToolDefinition, next, tool.id, email));
      return tool.versions[tool.versions.length - 1];
    },
  },
  {
    method: 'POST',
    pattern: /^\/tools\/(?<id>[^/]+)\/test$/,
    permission: 'tools.manage',
    plane: 'workspace',
    run: ({ params }) => {
      const tool = findTool(params.id!);
      const red = tool.health.state === 'red';
      const drift = tool.health.drift;
      if (!red) {
        tool.health = { ...tool.health, state: drift ? 'amber' : 'green', latency_ms: 154 };
      }
      return {
        ok: !red,
        status: red ? 504 : 200,
        latency_ms: red ? 8000 : 154,
        bytes: red ? 0 : 212,
        masked_response: red
          ? null
          : { data: { status: 'failed', amount: 250000, account: '****4821' } },
        drift: drift
          ? [{ path: 'data.settled_at', problem: 'Expected a string but received a number.' }]
          : [],
        error: red ? 'Connection timed out after 8000 ms' : null,
      };
    },
  },
  {
    method: 'GET',
    pattern: /^\/connections$/,
    permission: 'connections.manage',
    plane: 'workspace',
    run: () => items(store.connections.map(publicConnection)),
  },
  {
    method: 'POST',
    pattern: /^\/connections$/,
    permission: 'connections.manage',
    plane: 'workspace',
    run: ({ body }) => {
      const secret = body.secret;
      const record = {
        id: id('con'),
        name: String(body.name),
        base_url: String(body.base_url),
        allowed_hosts: body.allowed_hosts as string[],
        auth_type: body.auth_type as 'none',
        auth_header_name: (body.auth_header_name as string | undefined) ?? null,
        test_path: (body.test_path as string | undefined) ?? null,
        has_secret: typeof secret === 'string' && secret.length > 0,
        secret_updated_at: secret ? Date.now() : null,
        tools_using: 0,
        created_at: Date.now(),
        updated_at: Date.now(),
      };
      store.connections.push(record);
      return record;
    },
  },
  {
    method: 'GET',
    pattern: /^\/connections\/(?<id>[^/]+)$/,
    permission: 'connections.manage',
    plane: 'workspace',
    run: ({ params }) =>
      store.connections.find((x) => x.id === params.id) ??
      fail(404, 'not_found', 'Connection not found.'),
  },
  {
    method: 'PATCH',
    pattern: /^\/connections\/(?<id>[^/]+)$/,
    permission: 'connections.manage',
    plane: 'workspace',
    run: ({ params, body }) => {
      const c = store.connections.find((x) => x.id === params.id);
      if (!c) fail(404, 'not_found', 'Connection not found.');
      if (typeof body.name === 'string') c.name = body.name;
      if (typeof body.base_url === 'string') c.base_url = body.base_url;
      if ('test_path' in body) c.test_path = (body.test_path as string | null) ?? null;
      if (body.allowed_hosts) c.allowed_hosts = body.allowed_hosts as string[];
      if (typeof body.auth_header_name === 'string') c.auth_header_name = body.auth_header_name;
      c.updated_at = Date.now();
      return c;
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/connections\/(?<id>[^/]+)$/,
    permission: 'connections.manage',
    plane: 'workspace',
    run: ({ params }) => {
      const c = store.connections.find((x) => x.id === params.id);
      if (!c) fail(404, 'not_found', 'Connection not found.');
      if (c.tools_using > 0) fail(409, 'in_use', 'Tools still use this connection.');
      store.connections = store.connections.filter((x) => x.id !== params.id);
      return undefined;
    },
  },
  {
    method: 'PUT',
    pattern: /^\/connections\/(?<id>[^/]+)\/secret$/,
    permission: 'connections.manage',
    plane: 'workspace',
    run: ({ params }) => {
      const c = store.connections.find((x) => x.id === params.id);
      if (!c) fail(404, 'not_found', 'Connection not found.');
      c.has_secret = true;
      c.secret_updated_at = Date.now();
      c.updated_at = Date.now();
      return c;
    },
  },
  {
    method: 'POST',
    pattern: /^\/connections\/(?<id>[^/]+)\/test$/,
    permission: 'connections.manage',
    plane: 'workspace',
    run: ({ params }) => {
      const c = store.connections.find((x) => x.id === params.id);
      if (!c) fail(404, 'not_found', 'Connection not found.');
      return c.has_secret || c.auth_type === 'none'
        ? { ok: true, status: 200, latency_ms: 96, error: null }
        : {
            ok: false,
            status: 401,
            latency_ms: 88,
            error: 'No secret is set for this connection.',
          };
    },
  },
  {
    method: 'GET',
    pattern: /^\/case-types$/,
    permission: 'case_types.manage',
    plane: 'workspace',
    run: () => {
      const current = store.caseTypeVersions[store.caseTypeVersions.length - 1]!;
      return items([
        {
          id: 'ct_1',
          key: current.definition.key,
          name: current.definition.name,
          status: 'active',
          current_version: current.version,
          current_version_id: current.id,
          open_cases: seed.CASES.filter((c) => c.state !== 'resolved').length,
          updated_at: current.created_at,
        },
      ]);
    },
  },
  {
    method: 'POST',
    pattern: /^\/case-types$/,
    permission: 'case_types.manage',
    plane: 'workspace',
    run: () => fail(409, 'conflict', 'The mock has one case type and cannot create another.'),
  },
  {
    method: 'GET',
    pattern: /^\/case-types\/(?<id>[^/]+)$/,
    permission: 'case_types.manage',
    plane: 'workspace',
    run: ({ params }) => {
      if (params.id !== 'ct_1') fail(404, 'not_found', 'Case type not found.');
      const current = store.caseTypeVersions[store.caseTypeVersions.length - 1]!;
      return {
        id: 'ct_1',
        key: current.definition.key,
        name: current.definition.name,
        status: 'active',
        current,
        versions: store.caseTypeVersions.map((v) => ({
          id: v.id,
          version: v.version,
          published_by: v.published_by,
          created_at: v.created_at,
        })),
      };
    },
  },
  {
    method: 'POST',
    pattern: /^\/case-types\/(?<id>[^/]+)\/versions$/,
    permission: 'case_types.manage',
    plane: 'workspace',
    run: ({ body, email }) => {
      const def = body.definition as CaseTypeDefinition;
      const version = store.caseTypeVersions.length + 1;
      const record = {
        id: `ctv_${version}`,
        version,
        definition: def,
        definition_hash: seed.hex(JSON.stringify(def)),
        published_by: email,
        created_at: Date.now(),
      };
      store.caseTypeVersions.push(record);
      return record;
    },
  },
  {
    method: 'POST',
    pattern: /^\/case-types\/(?<id>[^/]+)\/simulate$/,
    permission: 'simulator.view',
    plane: 'workspace',
    run: ({ body }) =>
      simulate(
        store.caseTypeVersions[store.caseTypeVersions.length - 1]!.definition,
        body.draft as RuleSet,
      ),
  },
  {
    method: 'GET',
    pattern: /^\/cases$/,
    permission: 'cases.view_status',
    plane: 'workspace',
    run: ({ query, role }) => {
      const states = (query.get('state') ?? '').split(',').filter(Boolean);
      const q = query.get('q')?.toLowerCase();
      const list = seed.CASES.filter(
        (c) =>
          (states.length === 0 || states.includes(c.state)) &&
          (!q || c.id.includes(q) || (c.external_ref ?? '').toLowerCase().includes(q)),
      ).map((c) =>
        role === 'support'
          ? { ...c, confidence: null, disposition: null as never, pending_action: false }
          : c,
      );
      return page(list, query);
    },
  },
  {
    method: 'GET',
    pattern: /^\/cases\/(?<id>[^/]+)$/,
    permission: 'cases.view_status',
    plane: 'workspace',
    run: ({ params, role }) => {
      const item =
        seed.CASES.find((c) => c.id === params.id) ?? fail(404, 'not_found', 'Case not found.');
      return role === 'support' ? seed.supportCase(item) : seed.fullCase(item);
    },
  },
  {
    method: 'GET',
    pattern: /^\/cases\/(?<id>[^/]+)\/trace$/,
    permission: 'cases.view_content',
    plane: 'workspace',
    run: ({ params }) => seed.traceFor(params.id!),
  },
  {
    method: 'POST',
    pattern: /^\/cases\/(?<id>[^/]+)\/(?:override|escalate|notes|retry)$/,
    permission: 'cases.note',
    plane: 'workspace',
    run: ({ params }) => ({ id: params.id, ok: true }),
  },
  {
    method: 'POST',
    pattern: /^\/cases\/(?<id>[^/]+)\/reveal$/,
    permission: 'values.reveal',
    plane: 'workspace',
    run: ({ body }) => ({ field: String(body.field), value: '0123456789', logged_at: Date.now() }),
  },
  {
    method: 'GET',
    pattern: /^\/approvals$/,
    permission: 'actions.decide',
    plane: 'workspace',
    run: ({ query }) => {
      const state = query.get('state') ?? 'awaiting_approval';
      const list = store.actions.filter((a) =>
        state === 'all' ? true : state === 'shadow' ? a.shadow : a.state === 'awaiting_approval',
      );
      return page(list, query);
    },
  },
  {
    method: 'GET',
    pattern: /^\/actions\/(?<id>[^/]+)$/,
    permission: 'cases.view_content',
    plane: 'workspace',
    run: ({ params }) => findAction(params.id!),
  },
  {
    method: 'POST',
    pattern: /^\/actions\/(?<id>[^/]+)\/approve$/,
    permission: 'actions.decide',
    plane: 'workspace',
    run: ({ params, email }) => {
      const a = findAction(params.id!);
      if (a.state !== 'awaiting_approval')
        fail(409, 'conflict', 'This action is no longer waiting.');
      return decide(a, 'approved', email, null);
    },
  },
  {
    method: 'POST',
    pattern: /^\/actions\/(?<id>[^/]+)\/answer$/,
    permission: 'actions.decide',
    plane: 'workspace',
    run: ({ params, body, email }) => {
      const a = findAction(params.id!);
      if (!a.inquiry) fail(409, 'not_an_inquiry', 'Only an inquiry can be answered.');
      if (a.state !== 'sent')
        fail(409, 'invalid_state', 'This inquiry is not waiting for an answer.');
      const answer = String(body.answer);
      if (!a.inquiry!.answers.includes(answer)) {
        fail(400, 'validation_error', 'That is not one of the allowed answers.');
      }
      const note = typeof body.note === 'string' && body.note ? ` ${body.note}` : '';
      return decide(a, 'confirmed', email, `answer:${answer}${note}`);
    },
  },
  {
    method: 'POST',
    pattern: /^\/actions\/(?<id>[^/]+)\/reject$/,
    permission: 'actions.decide',
    plane: 'workspace',
    run: ({ params, body, email }) => {
      const a = findAction(params.id!);
      if (a.state !== 'awaiting_approval')
        fail(409, 'conflict', 'This action is no longer waiting.');
      return decide(a, 'rejected', email, String(body.reason));
    },
  },
  {
    method: 'GET',
    pattern: /^\/ledger\/status$/,
    permission: 'ledger.view',
    plane: 'workspace',
    run: () => {
      const broken = ledgerBroken();
      return {
        last_verified_at: Date.now() - 6 * 60_000,
        last_verification_ok: !broken,
        last_block: seed.BLOCK,
        last_anchor_by_kind: seed.ANCHORS,
        unsealed_entries: 7,
        head_hash: seed.hex('head'),
        head_ws_seq: 427,
      };
    },
  },
  {
    method: 'GET',
    pattern: /^\/ledger\/verify$/,
    permission: 'ledger.verify',
    plane: 'workspace',
    run: () => verify(),
  },
  {
    method: 'GET',
    pattern: /^\/ledger\/blocks$/,
    permission: 'ledger.view',
    plane: 'workspace',
    run: () => items([seed.BLOCK]),
  },
  {
    method: 'GET',
    pattern: /^\/cases\/(?<id>[^/]+)\/proof$/,
    permission: 'proof.download',
    plane: 'workspace',
    run: ({ params }) => ({
      version: 1,
      generated_at: Date.now(),
      workspace_id: 'ws_demo',
      case_id: params.id,
      entries: [],
      proofs: [],
      blocks: [seed.BLOCK],
      anchors: seed.ANCHORS,
      keys: [],
      unsealed_entries: 0,
    }),
  },
  {
    method: 'GET',
    pattern: /^\/settings\/safety$/,
    permission: 'safety.manage',
    plane: 'workspace',
    run: () => store.safety,
  },
  {
    method: 'PATCH',
    pattern: /^\/settings\/safety$/,
    permission: 'safety.manage',
    plane: 'workspace',
    run: ({ body }) => {
      Object.assign(store.safety, body, { updated_at: Date.now() });
      return store.safety;
    },
  },
  {
    method: 'POST',
    pattern: /^\/settings\/safety\/proposals$/,
    permission: 'safety.manage',
    plane: 'workspace',
    run: ({ body, email }) => {
      const key = body.switch as SafetyKey;
      if (!body.value || store.safety.admin_count < 2) {
        store.safety[key] = Boolean(body.value);
        store.safety.updated_at = Date.now();
        return {
          id: id('psc'),
          switch: body.switch,
          value: body.value,
          proposed_by: email,
          proposed_at: Date.now(),
        };
      }
      const change = {
        id: id('psc'),
        switch: key,
        value: true,
        proposed_by: email,
        proposed_at: Date.now(),
      };
      store.safety.pending_changes.push(change);
      return change;
    },
  },
  {
    method: 'POST',
    pattern: /^\/settings\/safety\/proposals\/(?<id>[^/]+)\/confirm$/,
    permission: 'safety.manage',
    plane: 'workspace',
    run: ({ params, email }) => {
      const change = store.safety.pending_changes.find((c) => c.id === params.id);
      if (!change) fail(404, 'not_found', 'No such proposal.');
      if (change.proposed_by === email) {
        fail(409, 'same_admin', 'A different admin must confirm this change.');
      }
      store.safety[change.switch as SafetyKey] = change.value;
      store.safety.pending_changes = store.safety.pending_changes.filter((c) => c.id !== change.id);
      return store.safety;
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/settings\/safety\/proposals\/(?<id>[^/]+)$/,
    permission: 'safety.manage',
    plane: 'workspace',
    run: ({ params }) => {
      store.safety.pending_changes = store.safety.pending_changes.filter((c) => c.id !== params.id);
      return undefined;
    },
  },
  {
    method: 'GET',
    pattern: /^\/settings\/api-keys$/,
    permission: 'api_keys.manage',
    plane: 'workspace',
    run: () => items(store.apiKeys),
  },
  {
    method: 'POST',
    pattern: /^\/settings\/api-keys$/,
    permission: 'api_keys.manage',
    plane: 'workspace',
    run: ({ body, email }) => {
      const key = {
        id: id('key'),
        name: String(body.name),
        key_prefix: 'trk_live_' + seed.hex(String(body.name)).slice(0, 4),
        created_by: email,
        created_at: Date.now(),
        last_used_at: null,
        revoked_at: null,
      };
      store.apiKeys.push(key);
      return { key, secret: `${key.key_prefix}_${seed.hex(key.id).slice(0, 24)}` };
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/settings\/api-keys\/(?<id>[^/]+)$/,
    permission: 'api_keys.manage',
    plane: 'workspace',
    run: ({ params }) => {
      const key = store.apiKeys.find((k) => k.id === params.id);
      if (key) key.revoked_at = Date.now();
      return undefined;
    },
  },
  {
    method: 'GET',
    pattern: /^\/settings\/webhooks$/,
    permission: 'webhooks.manage',
    plane: 'workspace',
    run: () => items(store.webhooks),
  },
  {
    method: 'POST',
    pattern: /^\/settings\/webhooks$/,
    permission: 'webhooks.manage',
    plane: 'workspace',
    run: ({ body }) => {
      const endpoint = {
        id: id('whk'),
        name: String(body.name),
        url: String(body.url),
        events: body.events as never,
        status: 'active' as const,
        last_delivery_at: null,
        last_delivery_ok: null,
        created_at: Date.now(),
      };
      store.webhooks.push(endpoint);
      return { endpoint, signing_secret: `whsec_${seed.hex(endpoint.id).slice(0, 24)}` };
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/settings\/webhooks\/(?<id>[^/]+)$/,
    permission: 'webhooks.manage',
    plane: 'workspace',
    run: ({ params, body }) => {
      const w = store.webhooks.find((x) => x.id === params.id);
      if (!w) fail(404, 'not_found', 'Webhook not found.');
      Object.assign(w, body);
      return w;
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/settings\/webhooks\/(?<id>[^/]+)$/,
    permission: 'webhooks.manage',
    plane: 'workspace',
    run: ({ params }) => {
      store.webhooks = store.webhooks.filter((w) => w.id !== params.id);
      return undefined;
    },
  },
  {
    method: 'GET',
    pattern: /^\/settings\/webhooks\/(?<id>[^/]+)\/deliveries$/,
    permission: 'webhooks.manage',
    plane: 'workspace',
    run: () =>
      items([
        {
          id: 'del_1',
          event_id: 'evt_9',
          event: 'action.sent',
          attempt: 1,
          status: 200,
          ok: true,
          created_at: Date.now() - 3_600_000,
        },
      ]),
  },
  {
    method: 'GET',
    pattern: /^\/settings\/model-profile$/,
    permission: 'model_profile.manage',
    plane: 'workspace',
    run: () => ({ active_profile: store.modelProfile }),
  },
  {
    method: 'PUT',
    pattern: /^\/settings\/model-profile$/,
    permission: 'model_profile.manage',
    plane: 'workspace',
    run: ({ body }) => {
      store.modelProfile = String(body.active_profile);
      return { active_profile: store.modelProfile };
    },
  },
  {
    method: 'GET',
    pattern: /^\/settings\/break-glass$/,
    permission: 'break_glass.grant',
    plane: 'workspace',
    run: () => items(store.breakGlass),
  },
  {
    method: 'GET',
    pattern: /^\/config\/ai-profiles$/,
    permission: 'model_profile.manage',
    plane: 'workspace',
    run: () => [
      {
        name: 'onprem',
        label: 'On-premise (Ollama)',
        kind: 'onprem',
        model: 'qwen3.6',
        endpoint: 'http://localhost:11434/v1',
        active: store.modelProfile === 'onprem',
      },
      {
        name: 'hosted',
        label: 'Workers AI',
        kind: 'hosted',
        model: '@cf/meta/llama-3.3-70b',
        endpoint: 'https://gateway.ai.cloudflare.com',
        active: store.modelProfile === 'hosted',
      },
    ],
  },
  {
    method: 'POST',
    pattern: /^\/settings\/break-glass$/,
    permission: 'break_glass.grant',
    plane: 'workspace',
    run: ({ body, email }) => {
      const grant = {
        id: id('bg'),
        operator_email: String(body.operator_email),
        case_ids: body.case_ids as string[],
        reason: String(body.reason),
        requested_by: email,
        confirmed_by: null,
        starts_at: Date.now(),
        expires_at: Date.now() + Number(body.duration_minutes) * 60_000,
        revoked_at: null,
        status: 'active' as const,
        reads: 0,
      };
      store.breakGlass.push(grant);
      return grant;
    },
  },
  {
    method: 'POST',
    pattern: /^\/settings\/break-glass\/(?<id>[^/]+)\/revoke$/,
    permission: 'break_glass.grant',
    plane: 'workspace',
    run: ({ params }) => {
      const grant =
        store.breakGlass.find((g) => g.id === params.id) ??
        fail(404, 'not_found', 'No such grant.');
      grant.status = 'revoked';
      grant.revoked_at = Date.now();
      return grant;
    },
  },
  {
    method: 'GET',
    pattern: /^\/me$/,
    permission: 'any',
    run: ({ role, email }) => ({
      email,
      name: roleForIdentity(email).name,
      staff_id: '100482',
      role: role === 'support' ? 'viewer' : role === 'platform_operator' ? 'admin' : role,
      auth_mode: 'dev',
      signed_in_at: Date.now() - 3_600_000,
    }),
  },
  {
    method: 'GET',
    pattern: /^\/team$/,
    permission: 'members.manage',
    plane: 'workspace',
    run: () => store.team,
  },
  {
    method: 'POST',
    pattern: /^\/team$/,
    permission: 'members.manage',
    plane: 'workspace',
    run: ({ body, email }) => {
      const member = {
        id: id('stf'),
        staff_id: String(100000 + store.counter),
        name: String(body.name),
        email: String(body.email),
        role: body.role,
        status: 'invited',
        invited_by: email,
        created_at: Date.now(),
        last_sign_in_at: null,
      };
      store.team.push(member);
      return { ...member, one_time_password: 'mock-pass-word-0000' };
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/team\/(?<id>[^/]+)$/,
    permission: 'members.manage',
    plane: 'workspace',
    run: ({ params, body }) => {
      const member =
        store.team.find((m) => m.id === params.id) ?? fail(404, 'not_found', 'No such member.');
      Object.assign(member, body);
      return member;
    },
  },
  {
    method: 'GET',
    pattern: /^\/platform\/session$/,
    permission: 'platform.health.view',
    plane: 'platform',
    run: ({ role, email }): Session => ({
      plane: 'platform',
      user: { id: `usr_${role}`, name: roleForIdentity(email).name, email, role },
      workspace: null,
      permissions: MOCK_ROLE_PERMISSIONS[role],
      mfa_verified: true,
      mfa_enrolled: true,
      must_change_password: false,
      expires_at: Date.now() + 900_000,
      deployment_mode: 'hosted',
    }),
  },
  {
    method: 'GET',
    pattern: /^\/platform\/health$/,
    permission: 'platform.health.view',
    plane: 'platform',
    run: health,
  },
  {
    method: 'GET',
    pattern: /^\/platform\/metrics$/,
    permission: 'platform.metrics.view',
    plane: 'platform',
    run: ({ query }) => platformMetrics(Number(query.get('days') ?? 30)),
  },
  {
    method: 'GET',
    pattern: /^\/platform\/tenants$/,
    permission: 'platform.metrics.view',
    plane: 'platform',
    run: ({ query }) => page(store.tenants, query),
  },
  {
    method: 'POST',
    pattern: /^\/platform\/tenants$/,
    permission: 'platform.tenants.manage',
    plane: 'platform',
    run: ({ body }) => {
      if (store.tenants.some((t) => t.slug === body.slug)) {
        fail(409, 'conflict', 'That workspace address is taken.');
      }
      const t: Tenant = {
        id: id('ws'),
        name: String(body.name),
        slug: String(body.slug),
        plan: String(body.plan),
        region: String(body.region),
        status: 'active',
        created_at: Date.now(),
        usage: {
          cases_opened: { value: null, below_threshold: true },
          investigations: { value: null, below_threshold: true },
          tokens: { value: null, below_threshold: true },
          cost_minor: null,
          actions_sent: { value: null, below_threshold: true },
        },
        tool_health: { unknown: 0, green: 0, amber: 0, red: 0 },
        member_count: 1,
      };
      store.tenants.unshift(t);
      return {
        ...t,
        first_admin: {
          email: String(body.first_admin_email).toLowerCase(),
          staff_id: String(100000 + store.counter),
          one_time_password: 'mock-pass-word-0000',
        },
      };
    },
  },
  {
    method: 'GET',
    pattern: /^\/platform\/tenants\/(?<id>[^/]+)$/,
    permission: 'platform.metrics.view',
    plane: 'platform',
    run: ({ params }) =>
      store.tenants.find((t) => t.id === params.id) ?? fail(404, 'not_found', 'Tenant not found.'),
  },
  {
    method: 'POST',
    pattern: /^\/platform\/tenants\/(?<id>[^/]+)\/(?<verb>suspend|restore)$/,
    permission: 'platform.tenants.manage',
    plane: 'platform',
    run: ({ params }) => {
      const t = store.tenants.find((x) => x.id === params.id);
      if (!t) fail(404, 'not_found', 'Tenant not found.');
      t.status = params.verb === 'suspend' ? 'suspended' : 'active';
      return t;
    },
  },
];

export async function mockFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  await new Promise((resolve) => setTimeout(resolve, LATENCY_MS));
  const parsed = new URL(url, 'http://mock.local');
  const path = parsed.pathname.replace(/^\/api\/v1/, '');
  const method = (options.method ?? 'GET').toUpperCase();
  const headers = new Headers(options.headers);
  const who = roleForIdentity(headers.get('x-dev-user') ?? getDevUser());
  const body: Json =
    typeof options.body === 'string' && options.body ? (JSON.parse(options.body) as Json) : {};

  for (const route of routes) {
    if (route.method !== method) continue;
    const match = route.pattern.exec(path);
    if (!match) continue;
    const plane = who.role === 'platform_operator' ? 'platform' : 'workspace';
    if (route.plane && route.plane !== plane) {
      fail(403, 'wrong_plane', 'This session cannot use this part of the service.');
    }
    if (route.permission !== 'any' && !MOCK_ROLE_PERMISSIONS[who.role].includes(route.permission)) {
      fail(403, 'forbidden', 'Your role does not include this.');
    }
    const result = route.run({
      params: { ...match.groups },
      query: parsed.searchParams,
      body,
      role: who.role,
      email: who.email,
    });
    return structuredClone(result) as T;
  }
  return fail(404, 'not_found', `The mock has no handler for ${method} ${path}.`);
}

export function hasMockRoute(method: string, path: string): boolean {
  return routes.some((route) => route.method === method.toUpperCase() && route.pattern.test(path));
}
