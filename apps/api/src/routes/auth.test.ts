import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { clearAccessKeyCache } from '../auth/access';
import type { AppEnv } from '../env';
import { staff } from '../db/schema';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';
import { generateTestKey, jwksResponse, signJwt, type TestKey } from '../test/jwt';

const NOW = Date.UTC(2026, 9, 10, 12);
const DOMAIN = 'bank.cloudflareaccess.com';
const AUD = 'app-aud';

let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];
let key: TestKey;

function row(overrides: Partial<typeof staff.$inferInsert> = {}) {
  return {
    id: `usr_${Math.random().toString(36).slice(2)}`,
    staffId: String(100000 + Math.floor(Math.random() * 899999)),
    name: 'Someone',
    email: `someone${Math.random().toString(36).slice(2)}@bank.example`,
    role: 'analyst' as const,
    status: 'active' as const,
    invitedBy: null,
    createdAt: NOW - 1_000_000,
    lastSignInAt: NOW - 1000,
    ...overrides,
  };
}

function env(extra: Partial<AppEnv> = {}) {
  return {
    AUTH_MODE: 'dev',
    CACHE: createFakeKv().kv,
    EVIDENCE: createFakeR2().bucket,
    AI_PROFILES: '[]',
    ACCESS_TEAM_DOMAIN: DOMAIN,
    ACCESS_AUD: AUD,
    ADMIN_EMAILS: '',
    ...extra,
  } as unknown as AppEnv;
}

function app() {
  const jwks = (async () => jwksResponse(key)) as unknown as typeof fetch;
  return createApp({ db, fetch: jwks });
}

function me(headers: Record<string, string> = {}, e: AppEnv = env()) {
  return app().request('/api/v1/me', { headers }, e);
}

const json = async (res: Response) => JSON.parse(await res.text());
const count = (sql: string) => (sqlite.prepare(sql).get() as { n: number }).n;

async function token(email: string, overrides: Record<string, unknown> = {}) {
  return signJwt(key, {
    aud: [AUD],
    email,
    iss: `https://${DOMAIN}`,
    exp: Math.floor(Date.now() / 1000) + 600,
    ...overrides,
  });
}

beforeEach(async () => {
  clearAccessKeyCache();
  ({ db, sqlite } = createTestDb());
  key = await generateTestKey('k1');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('dev mode', () => {
  it('signs in dev@local as a virtual admin when nobody has been added', async () => {
    const body = await json(await me());
    expect(body).toMatchObject({ email: 'dev@local', role: 'admin', auth_mode: 'dev' });
    expect(count('select count(*) as n from staff')).toBe(0);
  });

  it('uses the staff row for dev@local once it exists', async () => {
    await db
      .insert(staff)
      .values(row({ email: 'dev@local', name: 'Dev Admin', staffId: '100001', role: 'admin' }));
    expect(await json(await me())).toMatchObject({ name: 'Dev Admin', staff_id: '100001' });
    await db.update(staff).set({ status: 'suspended' });
    expect((await me()).status).toBe(403);
  });

  it('lets a developer act as someone else by staff ID or email', async () => {
    await db
      .insert(staff)
      .values(
        row({ email: 'tunde@bank.example', staffId: '100731', name: 'Tunde', role: 'analyst' }),
      );
    for (const identity of ['100731', 'tunde@bank.example', 'TUNDE@bank.example']) {
      const body = await json(await me({ 'x-dev-user': identity }));
      expect(body, identity).toMatchObject({
        email: 'tunde@bank.example',
        role: 'analyst',
        staff_id: '100731',
      });
    }
  });

  it('rejects someone who is not on the team', async () => {
    const res = await me({ 'x-dev-user': '999999' });
    expect(res.status).toBe(403);
    expect(await json(res)).toMatchObject({ error: { code: 'no_access' } });
  });
});

describe('staff rules', () => {
  beforeEach(async () => {
    await db.insert(staff).values([
      row({ email: 'sus@bank.example', staffId: '200001', status: 'suspended' }),
      row({
        email: 'new@bank.example',
        staffId: '200002',
        status: 'invited',
        lastSignInAt: null,
      }),
      row({ email: 'old@bank.example', staffId: '200003', lastSignInAt: NOW - 3 * 3_600_000 }),
      row({ email: 'view@bank.example', staffId: '200004', role: 'viewer' }),
    ]);
  });

  it('blocks suspended people on their very next request', async () => {
    const res = await me({ 'x-dev-user': '200001' });
    expect(res.status).toBe(403);
    expect(await json(res)).toMatchObject({ error: { code: 'suspended' } });
    await db.update(staff).set({ status: 'active' });
    expect((await me({ 'x-dev-user': '200001' })).status).toBe(200);
  });

  it('activates an invited person on first sign-in and records it once', async () => {
    const first = await json(await me({ 'x-dev-user': '200002' }));
    expect(first).toMatchObject({ email: 'new@bank.example' });
    expect(sqlite.prepare(`select status from staff where staff_id = '200002'`).get()).toEqual({
      status: 'active',
    });
    expect(count(`select count(*) as n from access_events where action = 'first_sign_in'`)).toBe(1);
    await me({ 'x-dev-user': '200002' });
    expect(count(`select count(*) as n from access_events where action = 'first_sign_in'`)).toBe(1);
  });

  it('refreshes the last sign-in time only when it is more than an hour old', async () => {
    const before = (
      sqlite.prepare(`select last_sign_in_at as t from staff where staff_id = '200003'`).get() as {
        t: number;
      }
    ).t;
    await me({ 'x-dev-user': '200003' });
    const after = (
      sqlite.prepare(`select last_sign_in_at as t from staff where staff_id = '200003'`).get() as {
        t: number;
      }
    ).t;
    expect(after).toBeGreaterThan(before);
    await me({ 'x-dev-user': '200003' });
    const again = (
      sqlite.prepare(`select last_sign_in_at as t from staff where staff_id = '200003'`).get() as {
        t: number;
      }
    ).t;
    expect(again).toBe(after);
  });

  it('enforces the role on permissions', async () => {
    const res = await app().request('/api/v1/team', { headers: { 'x-dev-user': '200004' } }, env());
    expect(res.status).toBe(403);
  });
});

describe('Cloudflare Access mode', () => {
  const accessEnv = (extra: Partial<AppEnv> = {}) => env({ AUTH_MODE: 'access', ...extra });

  it('rejects requests without a token', async () => {
    const res = await me({}, accessEnv());
    expect(res.status).toBe(401);
    expect(await json(res)).toMatchObject({ error: { code: 'unauthorized' } });
  });

  it('rejects bad tokens with a generic message and logs only the reason', async () => {
    const wrongAudience = await token('a@bank.example', { aud: ['other'] });
    const res = await me({ 'cf-access-jwt-assertion': wrongAudience }, accessEnv());
    expect(res.status).toBe(401);
    expect(JSON.stringify(await json(res))).not.toContain('audience');
    const logged = vi.mocked(console.error).mock.calls.flat().join('\n');
    expect(logged).toContain('wrong audience');
    expect(logged).not.toContain(wrongAudience);
  });

  it('signs in a team member from a valid token', async () => {
    await db
      .insert(staff)
      .values(row({ email: 'ada@bank.example', staffId: '300001', name: 'Ada', role: 'admin' }));
    const res = await me(
      { 'cf-access-jwt-assertion': await token('ADA@bank.example') },
      accessEnv(),
    );
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({
      email: 'ada@bank.example',
      role: 'admin',
      auth_mode: 'access',
    });
  });

  it('ignores the developer header', async () => {
    await db
      .insert(staff)
      .values(row({ email: 'ada@bank.example', staffId: '300001', role: 'admin' }));
    const res = await me({ 'x-dev-user': '300001' }, accessEnv());
    expect(res.status).toBe(401);
  });

  it('does not let a valid Access login in unless they are on the team', async () => {
    await db
      .insert(staff)
      .values(row({ email: 'ada@bank.example', staffId: '300001', role: 'admin' }));
    const res = await me(
      { 'cf-access-jwt-assertion': await token('stranger@bank.example') },
      accessEnv(),
    );
    expect(res.status).toBe(403);
    expect(await json(res)).toMatchObject({ error: { code: 'no_access' } });
  });

  it('turns the first listed admin into the first admin, once, when the team is empty', async () => {
    const e = accessEnv({ ADMIN_EMAILS: 'boss@bank.example, other@bank.example' });
    const res = await me({ 'cf-access-jwt-assertion': await token('boss@bank.example') }, e);
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({
      email: 'boss@bank.example',
      role: 'admin',
      name: 'Boss',
    });
    expect(count('select count(*) as n from staff')).toBe(1);
    expect(count(`select count(*) as n from access_events where action = 'first_sign_in'`)).toBe(1);

    const second = await me({ 'cf-access-jwt-assertion': await token('other@bank.example') }, e);
    expect(second.status).toBe(403);
    expect(count('select count(*) as n from staff')).toBe(1);
  });

  it('does not bootstrap anyone who is not listed as an admin', async () => {
    const e = accessEnv({ ADMIN_EMAILS: 'boss@bank.example' });
    const res = await me({ 'cf-access-jwt-assertion': await token('intruder@bank.example') }, e);
    expect(res.status).toBe(403);
    expect(count('select count(*) as n from staff')).toBe(0);
  });

  it('fails closed for unknown auth modes', async () => {
    expect((await me({}, env({ AUTH_MODE: 'open' as never }))).status).toBe(401);
    expect((await me({}, env({ AUTH_MODE: '' as never }))).status).toBe(401);
  });

  it('keeps health and the OpenAPI document public', async () => {
    const e = accessEnv();
    expect((await app().request('/api/v1/health', {}, e)).status).toBe(200);
    expect((await app().request('/api/v1/openapi.json', {}, e)).status).toBe(200);
  });
});

describe('platform operator session', () => {
  const operator = env({ PLATFORM_OPERATORS: 'super@trails.local' });
  const session = (headers: Record<string, string>) =>
    app().request('/api/v1/session', { headers }, operator);

  it('returns the platform plane for an operator with the second factor', async () => {
    const res = await session({ 'x-dev-user': 'super@trails.local', 'x-platform-mfa': '000000' });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({
      plane: 'platform',
      workspace: null,
      user: { role: 'platform_operator' },
    });
  });

  it('does not treat an operator without the second factor as a workspace user', async () => {
    const res = await session({ 'x-dev-user': 'super@trails.local' });
    expect(res.status).toBe(403);
  });
});
