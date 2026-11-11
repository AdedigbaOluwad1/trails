import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { totpCode, totpStep } from '../auth/totp';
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
    REQUIRE_MFA: 'false',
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

async function settle(cookie: string, current: string, next: string) {
  const res = await createApp({ db }).request(
    '/api/v1/auth/password',
    {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ current_password: current, new_password: next }),
    },
    env(),
  );
  expect(res.status).toBe(204);
  return cookieOf(res) || cookie;
}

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
    const headers = {
      cookie: await settle(
        cookieOf(res),
        tenant.first_admin.one_time_password,
        'a long new password',
      ),
    };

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
    const cookie = await settle(
      cookieOf(adminLogin),
      tenant.first_admin.one_time_password,
      'a long new password',
    );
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
    const tunde = await settle(cookieOf(own), member.one_time_password, 'tunde picked this one');
    const roster = await send('/team', { headers: { cookie: tunde } });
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

describe('changing and resetting passwords', () => {
  const send = (path: string, init: RequestInit = {}) =>
    createApp({ db }).request(`/api/v1${path}`, init, env());
  const json = { 'content-type': 'application/json' };
  const mustChange = async (cookie: string) =>
    (
      (await (await send('/session', { headers: { cookie } })).json()) as {
        must_change_password: boolean;
      }
    ).must_change_password;
  const post = (path: string, cookie: string, body?: unknown) =>
    send(path, {
      method: 'POST',
      headers: { cookie, ...json },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const code = async (res: Response) =>
    ((await res.json()) as { error: { code: string } }).error.code;

  async function setup() {
    const op = cookieOf(
      await login({ email: 'admin@trails.local', password: ADMIN.ADMIN_PASSWORD }),
    );
    const made = (await (
      await post('/platform/tenants', op, {
        name: 'Acme Bank',
        slug: 'acme-bank',
        plan: 'pilot',
        region: 'ng',
        first_admin_email: 'ada@acme.example',
        first_admin_name: 'Ada Obi',
      })
    ).json()) as { id: string; first_admin: { one_time_password: string } };
    const ada = cookieOf(
      await login({ email: 'ada@acme.example', password: made.first_admin.one_time_password }),
    );
    return { op, ada, tenantId: made.id, otp: made.first_admin.one_time_password };
  }

  it('holds a new admin to the change screen until they pick their own password', async () => {
    const { ada, otp } = await setup();
    expect(await mustChange(ada)).toBe(true);
    const blocked = await send('/team', { headers: { cookie: ada } });
    expect(blocked.status).toBe(403);
    expect(await code(blocked)).toBe('password_change_required');

    const body = (current: string, next: string) => ({
      current_password: current,
      new_password: next,
    });
    expect((await post('/auth/password', ada, body('wrong', 'a long new password'))).status).toBe(
      401,
    );
    expect((await post('/auth/password', ada, body(otp, 'short'))).status).toBe(400);
    expect((await post('/auth/password', ada, body(otp, otp))).status).toBe(400);

    const fresh = await settle(ada, otp, 'a long new password');
    expect((await send('/team', { headers: { cookie: fresh } })).status).toBe(200);
    expect(await mustChange(fresh)).toBe(false);
    expect((await login({ email: 'ada@acme.example', password: otp })).status).toBe(401);
    expect(
      (await login({ email: 'ada@acme.example', password: 'a long new password' })).status,
    ).toBe(200);
  });

  it('ends the old sessions when a password changes, and keeps the one that changed it', async () => {
    const { ada, otp } = await setup();
    const fresh = await settle(ada, otp, 'a long new password');
    const stale = await send('/session', { headers: { cookie: ada } });
    expect(stale.status).toBe(401);
    expect(await code(stale)).toBe('session_ended');
    expect((await send('/session', { headers: { cookie: fresh } })).status).toBe(200);
  });

  it('lets an admin reset a teammate, ends their session, and not their own', async () => {
    const { ada: first, otp } = await setup();
    const ada = await settle(first, otp, 'a long new password');
    const invited = (await (
      await post('/team', ada, {
        name: 'Tunde Bello',
        email: 'tunde@acme.example',
        staff_id: '555123',
        role: 'analyst',
      })
    ).json()) as { id: string; one_time_password: string };
    const tundeFirst = cookieOf(
      await login({ email: 'tunde@acme.example', password: invited.one_time_password }),
    );
    const tunde = await settle(tundeFirst, invited.one_time_password, 'tunde picked this one');
    expect((await send('/cases', { headers: { cookie: tunde } })).status).toBe(200);

    const reset = await post(`/team/${invited.id}/password-reset`, ada);
    expect(reset.status).toBe(200);
    const fresh = (await reset.json()) as { one_time_password: string };
    const ended = await send('/cases', { headers: { cookie: tunde } });
    expect(ended.status).toBe(401);
    expect(await code(ended)).toBe('session_ended');
    expect(
      (await login({ email: 'tunde@acme.example', password: 'tunde picked this one' })).status,
    ).toBe(401);
    const again = cookieOf(
      await login({ email: 'tunde@acme.example', password: fresh.one_time_password }),
    );
    expect((await send('/cases', { headers: { cookie: again } })).status).toBe(403);

    const roster = (await (await send('/team', { headers: { cookie: ada } })).json()) as {
      id: string;
      email: string;
    }[];
    const own = roster.find((m) => m.email === 'ada@acme.example');
    expect((await post(`/team/${own?.id}/password-reset`, ada)).status).toBe(409);
    expect((await post(`/team/${invited.id}/password-reset`, again)).status).toBe(403);
  });

  it('lets the platform operator reset a workspace admin and ends their session', async () => {
    const { op, ada, tenantId, otp } = await setup();
    const path = `/platform/tenants/${tenantId}/admin-password-reset`;
    expect((await post(path, op, { email: 'nobody@acme.example' })).status).toBe(404);
    const res = await post(path, op, { email: 'ada@acme.example' });
    expect(res.status).toBe(200);
    const fresh = (await res.json()) as { one_time_password: string };
    expect((await send('/session', { headers: { cookie: ada } })).status).toBe(401);
    expect((await login({ email: 'ada@acme.example', password: otp })).status).toBe(401);
    expect(
      (await login({ email: 'ada@acme.example', password: fresh.one_time_password })).status,
    ).toBe(200);
  });

  it('lets the platform admin change their own password and keeps it over the env value', async () => {
    const { op } = await setup();
    const fresh = await settle(op, ADMIN.ADMIN_PASSWORD, 'operator new password');
    expect((await send('/platform/tenants', { headers: { cookie: fresh } })).status).toBe(200);
    expect((await send('/platform/tenants', { headers: { cookie: op } })).status).toBe(401);
    expect(
      (await login({ email: 'admin@trails.local', password: ADMIN.ADMIN_PASSWORD })).status,
    ).toBe(401);
    expect(
      (await login({ email: 'admin@trails.local', password: 'operator new password' })).status,
    ).toBe(200);
  });
});

describe('second factor', () => {
  const withMfa = () =>
    env({
      REQUIRE_MFA: 'true',
      SECRETS_MASTER_KEY: 'a-master-key-that-is-at-least-32-chars-long',
    });
  const send = (path: string, init: RequestInit = {}) =>
    createApp({ db }).request(`/api/v1${path}`, init, kvEnv);
  let kvEnv: AppEnv;
  const post = (path: string, cookie: string, body?: unknown) =>
    send(path, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const loginMfa = (email: string, password: string) =>
    send('/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
  const codeFor = async (secret: string, offset = 0) =>
    totpCode(secret, totpStep(Date.now()) + offset);
  const asJson = async <T>(res: Response) => (await res.json()) as T;

  beforeEach(() => {
    kvEnv = withMfa();
  });

  async function enrolOperator() {
    const first = await loginMfa('admin@trails.local', ADMIN.ADMIN_PASSWORD);
    const cookie = cookieOf(first);
    const { secret } = await asJson<{ secret: string }>(await post('/auth/mfa/setup', cookie));
    const done = await post('/auth/mfa/verify', cookie, { code: await codeFor(secret) });
    return { first, cookie, secret, done };
  }

  it('holds an operator to the second factor, then opens the console for a short session', async () => {
    const first = await loginMfa('admin@trails.local', ADMIN.ADMIN_PASSWORD);
    expect((await asJson<{ mfa: string }>(first.clone())).mfa).toBe('enroll');
    const cookie = cookieOf(first);
    const maxAge = Number(/Max-Age=(\d+)/.exec(first.headers.get('set-cookie') ?? '')?.[1]);
    expect(maxAge).toBeLessThanOrEqual(15 * 60);

    const blocked = await send('/platform/tenants', { headers: { cookie } });
    expect(blocked.status).toBe(401);
    expect((await asJson<{ error: { code: string } }>(blocked)).error.code).toBe('mfa_required');
    expect(await asJson(await send('/session', { headers: { cookie } }))).toMatchObject({
      plane: 'platform',
      mfa_verified: false,
      mfa_enrolled: false,
    });

    const { secret } = await asJson<{ secret: string }>(await post('/auth/mfa/setup', cookie));
    expect((await post('/auth/mfa/verify', cookie, { code: '000000' })).status).toBe(401);
    const done = await post('/auth/mfa/verify', cookie, { code: await codeFor(secret) });
    expect(done.status).toBe(204);
    const open = { cookie: cookieOf(done) };
    expect((await send('/platform/tenants', { headers: open })).status).toBe(200);
    expect(await asJson(await send('/session', { headers: open }))).toMatchObject({
      mfa_verified: true,
      mfa_enrolled: true,
    });
  });

  it('asks an enrolled operator for the code on the next sign-in and refuses a replayed one', async () => {
    const { secret } = await enrolOperator();
    const again = await loginMfa('admin@trails.local', ADMIN.ADMIN_PASSWORD);
    expect((await asJson<{ mfa: string }>(again.clone())).mfa).toBe('verify');
    const cookie = cookieOf(again);
    expect((await send('/platform/tenants', { headers: { cookie } })).status).toBe(401);

    const used = await codeFor(secret);
    expect((await post('/auth/mfa/verify', cookie, { code: used })).status).toBe(401);
    const next = await post('/auth/mfa/verify', cookie, { code: await codeFor(secret, 1) });
    expect(next.status).toBe(204);
    expect((await post('/auth/mfa/setup', cookieOf(next))).status).toBe(409);
  });

  it('locks the code check after five wrong tries', async () => {
    const first = await loginMfa('admin@trails.local', ADMIN.ADMIN_PASSWORD);
    const cookie = cookieOf(first);
    const { secret } = await asJson<{ secret: string }>(await post('/auth/mfa/setup', cookie));
    for (let i = 0; i < 5; i++) {
      expect((await post('/auth/mfa/verify', cookie, { code: '000000' })).status).toBe(401);
    }
    expect((await post('/auth/mfa/verify', cookie, { code: await codeFor(secret) })).status).toBe(
      429,
    );
  });

  it('requires it of a workspace admin but not of an analyst', async () => {
    const { done } = await enrolOperator();
    const made = await asJson<{ first_admin: { one_time_password: string } }>(
      await post('/platform/tenants', cookieOf(done), {
        name: 'Acme Bank',
        slug: 'acme-bank',
        plan: 'pilot',
        region: 'ng',
        first_admin_email: 'ada@acme.example',
        first_admin_name: 'Ada Obi',
      }),
    );
    const otp = made.first_admin.one_time_password;
    const first = await loginMfa('ada@acme.example', otp);
    expect((await asJson<{ mfa: string }>(first.clone())).mfa).toBe('enroll');
    const ada = cookieOf(first);
    expect((await send('/team', { headers: { cookie: ada } })).status).toBe(401);
    expect((await send('/platform/tenants', { headers: { cookie: ada } })).status).toBe(403);

    const { secret } = await asJson<{ secret: string }>(await post('/auth/mfa/setup', ada));
    const verified = await post('/auth/mfa/verify', ada, { code: await codeFor(secret) });
    expect(verified.status).toBe(204);
    const changed = await post('/auth/password', cookieOf(verified), {
      current_password: otp,
      new_password: 'a long new password',
    });
    expect(changed.status).toBe(204);
    const adaOpen = cookieOf(changed);
    expect((await send('/team', { headers: { cookie: adaOpen } })).status).toBe(200);

    const invited = await asJson<{ one_time_password: string }>(
      await post('/team', adaOpen, {
        name: 'Tunde Bello',
        email: 'tunde@acme.example',
        staff_id: '555123',
        role: 'analyst',
      }),
    );
    const tunde = await loginMfa('tunde@acme.example', invited.one_time_password);
    expect((await asJson<{ mfa: string }>(tunde.clone())).mfa).toBe('none');
    expect(
      await asJson(await send('/session', { headers: { cookie: cookieOf(tunde) } })),
    ).toMatchObject({ plane: 'workspace', mfa_verified: true });
  });
});
