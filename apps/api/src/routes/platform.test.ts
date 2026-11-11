import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEMO_WORKSPACE_ID } from '@trails/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { scopeFor } from '../db/scope';
import { staff } from '../db/schema';
import type { AppEnv } from '../env';
import { PLATFORM_PATH_PREFIX, platformGuard } from '../middleware/planes';
import { createCase } from '../services/cases';
import { bumpCounter, COUNTER_METRICS } from '../services/platformCounters';
import { createFakeKv, createTestDb } from '../test/db';

const OPERATOR = 'ops@trails.example';
const MFA = { 'x-platform-mfa': '000000' };

let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];

beforeEach(async () => {
  ({ db, sqlite } = createTestDb());
  await db.insert(staff).values({
    id: 'usr_ada',
    staffId: '100001',
    name: 'Ada Admin',
    email: 'ada@bank.example',
    role: 'admin',
    status: 'active',
    invitedBy: null,
    createdAt: 1,
    lastSignInAt: Date.now(),
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

function call(
  method: string,
  path: string,
  options: { body?: unknown; as?: string; headers?: Record<string, string> } = {},
) {
  const env = {
    AUTH_MODE: 'dev',
    CACHE: createFakeKv().kv,
    AI_PROFILES: '[]',
    PLATFORM_OPERATORS: OPERATOR,
  } as unknown as AppEnv;
  return createApp({ db }).request(
    `/api/v1${path}`,
    {
      method,
      headers: {
        'content-type': 'application/json',
        'x-dev-user': options.as ?? OPERATOR,
        ...options.headers,
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    },
    env,
  );
}

const asOperator = (method: string, path: string, body?: unknown) =>
  call(method, path, { body, headers: MFA });
const json = async (res: Response) => JSON.parse(await res.text());

const newTenant = {
  name: 'Acme Bank',
  slug: 'acme-bank',
  plan: 'pilot',
  region: 'ng',
  first_admin_email: 'founder@acme.example',
  first_admin_name: 'Funke Founder',
};

describe('route guards', () => {
  it('guards every platform route with the platform guard', () => {
    const routes = createApp().routes;
    const platform = routes.filter(
      (r) => r.path.startsWith(`${PLATFORM_PATH_PREFIX}/`) && r.handler !== platformGuard,
    );
    expect(platform.length).toBeGreaterThan(6);
    const guards = routes.filter((r) => r.handler === platformGuard);
    expect(guards.length).toBeGreaterThan(0);
    for (const route of platform) {
      const covered = guards.some(
        (guard) =>
          (guard.method === 'ALL' || guard.method === route.method) &&
          (guard.path === route.path ||
            (guard.path.endsWith('/*') && route.path.startsWith(guard.path.slice(0, -1)))),
      );
      expect(covered, `${route.method} ${route.path}`).toBe(true);
      const index = routes.indexOf(route);
      const guardIndex = routes.findIndex((r) => guards.includes(r));
      expect(guardIndex, `${route.method} ${route.path}`).toBeLessThan(index);
    }
  });

  it('rejects a workspace session on platform routes', async () => {
    const res = await call('GET', '/platform/health', { as: 'ada@bank.example', headers: MFA });
    expect(res.status).toBe(403);
    expect((await json(res)).error.code).toBe('wrong_plane');
  });

  it('rejects a test-injected workspace user on platform routes', async () => {
    const app = createApp({ db, devUser: { email: 'ada@bank.example', role: 'admin' } });
    const res = await app.request('/api/v1/platform/tenants', {}, {
      AUTH_MODE: 'dev',
      CACHE: createFakeKv().kv,
      AI_PROFILES: '[]',
    } as unknown as AppEnv);
    expect(res.status).toBe(403);
  });

  it('rejects a platform session on workspace routes', async () => {
    for (const path of ['/session', '/metrics/workspace', '/cases']) {
      const res = await call('GET', path, { headers: MFA });
      expect([403]).toContain(res.status);
    }
  });
});

describe('platform sign-in', () => {
  it('requires the MFA confirmation', async () => {
    const missing = await call('GET', '/platform/session');
    expect(missing.status).toBe(401);
    expect((await json(missing)).error.code).toBe('mfa_required');
    const wrong = await call('GET', '/platform/session', {
      headers: { 'x-platform-mfa': '111111' },
    });
    expect(wrong.status).toBe(401);
  });

  it('returns a short-lived platform session', async () => {
    const before = Date.now();
    const res = await asOperator('GET', '/platform/session');
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.plane).toBe('platform');
    expect(body.workspace).toBeNull();
    expect(body.mfa_verified).toBe(true);
    expect(body.user.role).toBe('platform_operator');
    expect(body.permissions).toContain('platform.tenants.manage');
    expect(body.expires_at - before).toBeLessThanOrEqual(15 * 60 * 1000 + 1000);
  });

  it('rejects an identity outside the operator list', async () => {
    const res = await call('GET', '/platform/session', {
      as: 'stranger@x.example',
      headers: MFA,
    });
    expect(res.status).toBe(403);
  });

  it('accepts an operator from the operators table', async () => {
    sqlite
      .prepare(
        "insert into platform_operators (id, email, name, status, created_at) values ('po_1','row@trails.example','Row Op','active',1)",
      )
      .run();
    const res = await call('GET', '/platform/session', { as: 'row@trails.example', headers: MFA });
    expect(res.status).toBe(200);
    expect((await json(res)).user.name).toBe('Row Op');
  });
});

describe('tenant onboarding', () => {
  it('creates a workspace and an invited first admin without exposing credentials', async () => {
    const res = await asOperator('POST', '/platform/tenants', newTenant);
    expect(res.status).toBe(201);
    const text = await res.text();
    expect(text).not.toContain('token_hash');
    expect(text).not.toContain('invite');
    const tenant = JSON.parse(text);
    expect(tenant).toMatchObject({
      name: 'Acme Bank',
      slug: 'acme-bank',
      plan: 'pilot',
      region: 'ng',
      status: 'active',
      member_count: 1,
    });
    const admin = sqlite
      .prepare('select role, status, invited_by, workspace_id from staff where email = ?')
      .get('founder@acme.example') as Record<string, string>;
    expect(admin).toEqual({
      role: 'admin',
      status: 'invited',
      invited_by: OPERATOR,
      workspace_id: tenant.id,
    });
    const invite = sqlite
      .prepare('select token_hash, email from tenant_invites where tenant_id = ?')
      .get(tenant.id) as { token_hash: string; email: string };
    expect(invite.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(text).not.toContain(invite.token_hash);
  });

  it('refuses a taken slug or admin email', async () => {
    await asOperator('POST', '/platform/tenants', newTenant);
    const sameSlug = await asOperator('POST', '/platform/tenants', {
      ...newTenant,
      first_admin_email: 'other@acme.example',
    });
    expect(sameSlug.status).toBe(409);
    const sameEmail = await asOperator('POST', '/platform/tenants', {
      ...newTenant,
      slug: 'acme-two',
    });
    expect(sameEmail.status).toBe(409);
  });

  it('lets the invited admin sign in once', async () => {
    await asOperator('POST', '/platform/tenants', newTenant);
    const res = await call('GET', '/session', { as: 'founder@acme.example' });
    expect(res.status).toBe(200);
    expect((await json(res)).user.role).toBe('admin');
  });

  it('lists and reads tenants with bucketed usage', async () => {
    const created = await json(await asOperator('POST', '/platform/tenants', newTenant));
    const scope = scopeFor(created.id);
    const now = Date.now();
    for (let i = 0; i < 3; i++) await bumpCounter({ db, scope }, COUNTER_METRICS.casesOpened);
    for (let i = 0; i < 6; i++) await bumpCounter({ db, scope }, COUNTER_METRICS.investigations);
    void now;
    const page = await json(await asOperator('GET', '/platform/tenants'));
    const tenant = page.items.find((t: { id: string }) => t.id === created.id);
    expect(tenant.usage.cases_opened).toEqual({ value: null, below_threshold: true });
    expect(tenant.usage.investigations).toEqual({ value: 6, below_threshold: false });
    const one = await json(await asOperator('GET', `/platform/tenants/${created.id}`));
    expect(one.usage.investigations.value).toBe(6);
    const missing = await asOperator('GET', '/platform/tenants/ws_missing');
    expect(missing.status).toBe(404);
  });
});

describe('suspension', () => {
  async function setup() {
    const created = await json(await asOperator('POST', '/platform/tenants', newTenant));
    await db.insert(staff).values({
      id: 'usr_zed',
      workspaceId: created.id,
      staffId: '200002',
      name: 'Zed Analyst',
      email: 'zed@acme.example',
      role: 'analyst',
      status: 'active',
      invitedBy: null,
      createdAt: 1,
      lastSignInAt: Date.now(),
    });
    return created.id as string;
  }

  it('blocks sign-in, writes a tenant ledger entry and restores', async () => {
    const id = await setup();
    expect((await call('GET', '/session', { as: 'zed@acme.example' })).status).toBe(200);

    const suspended = await asOperator('POST', `/platform/tenants/${id}/suspend`, {
      reason: 'Contract dispute, pending review',
    });
    expect(suspended.status).toBe(200);
    expect((await json(suspended)).status).toBe('suspended');

    const blocked = await call('GET', '/session', { as: 'zed@acme.example' });
    expect(blocked.status).toBe(403);
    expect((await json(blocked)).error.code).toBe('workspace_suspended');
    const adminBlocked = await call('GET', '/session', { as: 'founder@acme.example' });
    expect(adminBlocked.status).toBe(403);

    const entry = sqlite
      .prepare(
        "select kind, output_json from ledger_entries where workspace_id = ? and kind = 'suspension'",
      )
      .get(id) as { kind: string; output_json: string };
    expect(JSON.parse(entry.output_json)).toMatchObject({
      action: 'suspended',
      reason: 'Contract dispute, pending review',
      operator: OPERATOR,
    });

    const again = await asOperator('POST', `/platform/tenants/${id}/suspend`, {
      reason: 'Contract dispute, pending review',
    });
    expect(again.status).toBe(409);

    const restored = await asOperator('POST', `/platform/tenants/${id}/restore`);
    expect((await json(restored)).status).toBe('active');
    expect((await call('GET', '/session', { as: 'zed@acme.example' })).status).toBe(200);
    const entries = sqlite
      .prepare(
        "select count(*) as n from ledger_entries where workspace_id = ? and kind = 'suspension'",
      )
      .get(id) as { n: number };
    expect(entries.n).toBe(2);
    expect((await asOperator('POST', `/platform/tenants/${id}/restore`)).status).toBe(409);
  });

  it('stops new cases in a suspended workspace and answers 404 for unknown tenants', async () => {
    const id = await setup();
    await asOperator('POST', `/platform/tenants/${id}/suspend`, {
      reason: 'Contract dispute, pending review',
    });
    await expect(
      createCase(
        { db, scope: scopeFor(id) },
        { caseType: 'dispute', intake: {}, idempotencyKey: 'k1' },
      ),
    ).rejects.toMatchObject({ code: 'workspace_suspended' });
    const res = await asOperator('POST', '/platform/tenants/ws_missing/suspend', {
      reason: 'Contract dispute, pending review',
    });
    expect(res.status).toBe(404);
  });
});

describe('platform metrics', () => {
  it('buckets small numbers and reports larger ones', async () => {
    const scope = scopeFor(DEMO_WORKSPACE_ID);
    for (let i = 0; i < 7; i++) {
      await bumpCounter({ db, scope }, COUNTER_METRICS.casesOpened);
      await bumpCounter({ db, scope }, COUNTER_METRICS.tokens, 100);
    }
    for (let i = 0; i < 2; i++) await bumpCounter({ db, scope }, COUNTER_METRICS.investigations);
    const body = await json(await asOperator('GET', '/platform/metrics?days=7'));
    expect(body.days).toBe(7);
    expect(body.daily).toHaveLength(7);
    expect(body.totals.cases_opened).toBe(7);
    expect(body.totals.tokens).toBe(700);
    expect(body.totals.investigations).toBe(0);
    expect(body.latency_ms).toEqual({ p50: 0, p95: 0, p99: 0 });
    const bad = await asOperator('GET', '/platform/metrics?days=5');
    expect(bad.status).toBe(400);
  });

  it('reports health with tool colours and workspace counts', async () => {
    const res = await asOperator('GET', '/platform/health');
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.tool_health).toEqual({ unknown: 0, green: 0, amber: 0, red: 0 });
    expect(body.active_workspaces).toBeGreaterThanOrEqual(1);
    expect(body.error_rate).toBe(0);
  });
});

describe('workspace metrics', () => {
  it('counts the signed-in workspace only', async () => {
    const res = await call('GET', '/metrics/workspace', { as: 'ada@bank.example' });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({
      cases_opened: 0,
      investigations: 0,
      tokens: 0,
      auto_resolve_rate: null,
      tool_health: { unknown: 0, green: 0, amber: 0, red: 0 },
      deadlines_at_risk: 0,
    });
  });
});

describe('platform code stays away from tenant content', () => {
  const root = join(import.meta.dirname, '..');
  const files = [
    'routes/platform.ts',
    'services/platformMetrics.ts',
    'services/platformCounters.ts',
    'services/tenants.ts',
    'auth/platform.ts',
    'middleware/planes.ts',
  ];
  const allowedRepos = ['platform', 'staff'];

  it.each(files)('%s reads no case, investigation, ledger or tool tables', (file) => {
    const source = readFileSync(join(root, file), 'utf8');
    expect(source).not.toMatch(/from '\.\.\/db\/schema'/);
    const repos = [...source.matchAll(/from '\.\.\/db\/repos\/(\w+)'/g)].map((m) => m[1]);
    for (const repo of repos) expect(allowedRepos, `${file} imports repos/${repo}`).toContain(repo);
  });
});
