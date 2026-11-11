import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { platformOperators } from '../db/schema';
import type { AppEnv } from '../env';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';

const SECRET = 'a-session-secret-that-is-long-enough-123';
const ADMIN = { ADMIN_EMAIL: 'Admin@Trails.Local', ADMIN_PASSWORD: 'correct horse battery' };

let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];

const env = (extra: Partial<AppEnv> = {}) =>
  ({
    AUTH_MODE: 'access',
    CACHE: createFakeKv().kv,
    EVIDENCE: createFakeR2().bucket,
    AI_PROFILES: '[]',
    SESSION_SECRET: SECRET,
    ...ADMIN,
    ...extra,
  }) as unknown as AppEnv;

const login = (body: unknown, e: AppEnv = env()) =>
  createApp({ db }).request(
    '/api/v1/auth/login',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    e,
  );

const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';

beforeEach(() => {
  ({ db, sqlite } = createTestDb());
});

describe('POST /auth/login', () => {
  it('seeds the admin on the first sign-in and opens the platform console', async () => {
    const res = await login({ email: 'admin@trails.local', password: ADMIN.ADMIN_PASSWORD });
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain('HttpOnly');

    const rows = await db.select().from(platformOperators);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.email).toBe('admin@trails.local');
    expect(rows[0]?.passwordHash).toMatch(/^pbkdf2\$/);
    expect(rows[0]?.passwordHash).not.toContain(ADMIN.ADMIN_PASSWORD);

    const headers = { cookie: cookieOf(res) };
    const session = await createApp({ db }).request('/api/v1/session', { headers }, env());
    expect(session.status).toBe(200);
    expect(await session.json()).toMatchObject({ plane: 'platform', mfa_verified: true });

    const tenants = await createApp({ db }).request('/api/v1/platform/tenants', { headers }, env());
    expect(tenants.status).toBe(200);
  });

  it('rejects a wrong password and an unknown email the same way', async () => {
    const wrong = await login({ email: 'admin@trails.local', password: 'nope' });
    const unknown = await login({ email: 'who@trails.local', password: ADMIN.ADMIN_PASSWORD });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    const [a, b] = (await Promise.all([wrong.json(), unknown.json()])) as {
      error: { code: string; message: string };
    }[];
    if (!a || !b) throw new Error('missing body');
    expect(a.error).toMatchObject({ code: 'invalid_credentials' });
    expect(a.error.message).toBe(b.error.message);
    expect(wrong.headers.get('set-cookie')).toBeNull();
  });

  it('keeps the first password and does not reseed over it', async () => {
    await login({ email: 'admin@trails.local', password: ADMIN.ADMIN_PASSWORD });
    const changed = env({ ADMIN_PASSWORD: 'a different one' });
    expect(
      (await login({ email: 'admin@trails.local', password: 'a different one' }, changed)).status,
    ).toBe(401);
    expect(
      (await login({ email: 'admin@trails.local', password: ADMIN.ADMIN_PASSWORD }, changed))
        .status,
    ).toBe(200);
  });

  it('says so when sign-in is not configured', async () => {
    const res = await login(
      { email: 'admin@trails.local', password: 'x' },
      env({ SESSION_SECRET: undefined }),
    );
    expect(res.status).toBe(503);
  });

  it('refuses a tampered or missing cookie', async () => {
    const res = await login({ email: 'admin@trails.local', password: ADMIN.ADMIN_PASSWORD });
    const cookie = cookieOf(res);
    const forged = `${cookie.slice(0, -2)}xx`;
    const open = (headers: Record<string, string>) =>
      createApp({ db }).request('/api/v1/platform/tenants', { headers }, env());
    expect((await open({ cookie: forged })).status).toBe(401);
    expect((await open({})).status).toBe(401);
  });
});

const sqliteHash = (email: string) =>
  (
    sqlite.prepare('select password_hash as h from staff where email = ?').get(email) as {
      h: string;
    }
  ).h;

describe('tenant admins and invited staff', () => {
  const send = (path: string, init: RequestInit, e: AppEnv = env()) =>
    createApp({ db }).request(`/api/v1${path}`, init, e);

  async function operatorCookie() {
    const res = await login({ email: 'admin@trails.local', password: ADMIN.ADMIN_PASSWORD });
    return cookieOf(res);
  }

  async function createTenant(cookie: string) {
    const res = await send('/platform/tenants', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Acme Bank',
        slug: 'acme-bank',
        plan: 'pilot',
        region: 'ng',
        first_admin_email: 'Ada@Acme.Example',
        first_admin_name: 'Ada Obi',
      }),
    });
    expect(res.status).toBe(201);
    return (await res.json()) as {
      id: string;
      first_admin: { email: string; staff_id: string; one_time_password: string };
    };
  }

  it('gives the first admin a one-time password that signs them into their workspace only', async () => {
    const tenant = await createTenant(await operatorCookie());
    expect(tenant.first_admin.email).toBe('ada@acme.example');
    expect(tenant.first_admin.one_time_password).toMatch(/^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/);

    const res = await login({
      email: 'ada@acme.example',
      password: tenant.first_admin.one_time_password,
    });
    expect(res.status).toBe(200);
    const headers = { cookie: cookieOf(res) };

    const session = await send('/session', { headers });
    expect(await session.json()).toMatchObject({
      plane: 'workspace',
      user: { email: 'ada@acme.example', role: 'admin' },
      workspace: { id: tenant.id },
    });
    expect((await send('/platform/tenants', { headers })).status).toBe(403);
    expect((await send('/team', { headers })).status).toBe(200);
  });

  it('does not store the one-time password and rejects a wrong one', async () => {
    const tenant = await createTenant(await operatorCookie());
    const stored = sqliteHash(tenant.first_admin.email);
    expect(stored).not.toContain(tenant.first_admin.one_time_password);
    const bad = await login({ email: 'ada@acme.example', password: 'nope-nope-nope-nope' });
    expect(bad.status).toBe(401);
  });

  it('lets an admin invite someone with their own one-time password, and stops a suspended member', async () => {
    const tenant = await createTenant(await operatorCookie());
    const adminLogin = await login({
      email: 'ada@acme.example',
      password: tenant.first_admin.one_time_password,
    });
    const cookie = cookieOf(adminLogin);
    const invited = await send('/team', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Tunde Bello',
        email: 'tunde@acme.example',
        staff_id: '555123',
        role: 'analyst',
      }),
    });
    expect(invited.status).toBe(201);
    const member = (await invited.json()) as { id: string; one_time_password: string };
    expect(member.one_time_password).toBeTruthy();

    const own = await login({ email: 'tunde@acme.example', password: member.one_time_password });
    expect(own.status).toBe(200);
    const roster = await send('/team', { headers: { cookie: cookieOf(own) } });
    expect(roster.status).toBe(403);

    await send(`/team/${member.id}`, {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'suspended' }),
    });
    const again = await login({ email: 'tunde@acme.example', password: member.one_time_password });
    expect(again.status).toBe(401);
  });
});
