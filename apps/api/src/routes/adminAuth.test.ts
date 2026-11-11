import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { platformOperators } from '../db/schema';
import type { AppEnv } from '../env';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';

const SECRET = 'a-session-secret-that-is-long-enough-123';
const ADMIN = { ADMIN_EMAIL: 'Admin@Trails.Local', ADMIN_PASSWORD: 'correct horse battery' };

let db: ReturnType<typeof createTestDb>['db'];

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
  ({ db } = createTestDb());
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
