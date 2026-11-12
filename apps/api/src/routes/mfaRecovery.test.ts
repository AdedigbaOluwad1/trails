import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { totpCode, totpStep } from '../auth/totp';
import { accessEvents, mfaFactors } from '../db/schema';
import type { AppEnv } from '../env';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';

const ADMIN_PASSWORD = 'correct horse battery';
const EVENT_NAMES = ['mfa_recovery_used', 'mfa_recovery_regenerated', 'mfa_reset'];

let db: ReturnType<typeof createTestDb>['db'];
let env: AppEnv;

const send = (path: string, init: RequestInit = {}) =>
  createApp({ db }).request(`/api/v1${path}`, init, env);
const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
const json = async <T>(res: Response) => (await res.json()) as T;
const post = (path: string, cookie: string, body?: unknown) =>
  send(path, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const login = (email: string, password: string) =>
  send('/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
const codeFor = (secret: string, offset = 0) => totpCode(secret, totpStep(Date.now()) + offset);

interface Verified {
  cookie: string;
  secret: string;
  codes: string[];
}

async function enrol(email: string, password: string): Promise<Verified> {
  const first = await login(email, password);
  const cookie = cookieOf(first);
  const { secret } = await json<{ secret: string }>(await post('/auth/mfa/setup', cookie));
  const done = await post('/auth/mfa/verify', cookie, { code: await codeFor(secret) });
  expect(done.status).toBe(200);
  const body = await json<{ recovery_codes: string[] | null }>(done.clone());
  return { cookie: cookieOf(done), secret, codes: body.recovery_codes ?? [] };
}

async function operator() {
  return enrol('admin@trails.local', ADMIN_PASSWORD);
}

async function workspaceAdmin(op: Verified) {
  const made = await json<{ id: string; first_admin: { one_time_password: string } }>(
    await post('/platform/tenants', op.cookie, {
      name: 'Acme Bank',
      slug: 'acme-bank',
      plan: 'pilot',
      region: 'ng',
      first_admin_email: 'ada@acme.example',
      first_admin_name: 'Ada Obi',
    }),
  );
  const otp = made.first_admin.one_time_password;
  const ada = await enrol('ada@acme.example', otp);
  const changed = await post('/auth/password', ada.cookie, {
    current_password: otp,
    new_password: 'a long new password',
  });
  expect(changed.status).toBe(204);
  return { tenantId: made.id, ada: { ...ada, cookie: cookieOf(changed) } };
}

const events = async () =>
  (await db.select().from(accessEvents)).filter((row) => EVENT_NAMES.includes(row.action));

beforeEach(() => {
  ({ db } = createTestDb());
  env = {
    AUTH_MODE: 'access',
    CACHE: createFakeKv().kv,
    EVIDENCE: createFakeR2().bucket,
    AI_PROFILES: '[]',
    SESSION_SECRET: 'a-session-secret-that-is-long-enough-123',
    REQUIRE_MFA: 'true',
    SECRETS_MASTER_KEY: 'a-master-key-that-is-at-least-32-chars-long',
    ADMIN_EMAIL: 'admin@trails.local',
    ADMIN_PASSWORD,
  } as unknown as AppEnv;
});

describe('recovery codes', () => {
  it('hands out ten codes once, at enrolment, and stores only hashes', async () => {
    const op = await operator();
    expect(op.codes).toHaveLength(10);
    expect(op.codes[0]).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    const stored = (await db.select().from(mfaFactors))[0]?.recoveryHashes ?? '';
    for (const code of op.codes) expect(stored).not.toContain(code.replace('-', ''));
    expect(JSON.parse(stored)).toHaveLength(10);

    const again = await login('admin@trails.local', ADMIN_PASSWORD);
    const next = await post('/auth/mfa/verify', cookieOf(again), {
      code: await codeFor(op.secret, 1),
    });
    expect((await json<{ recovery_codes: unknown }>(next)).recovery_codes).toBeNull();
  });

  it('signs in with a recovery code once, in any case and with or without the dash', async () => {
    const op = await operator();
    const first = op.codes[0] as string;
    const session = cookieOf(await login('admin@trails.local', ADMIN_PASSWORD));
    const used = await post('/auth/mfa/verify', session, { code: first.toLowerCase() });
    expect(used.status).toBe(200);
    expect(await json(used.clone())).toMatchObject({ recovery_remaining: 9 });
    expect((await send('/platform/tenants', { headers: { cookie: cookieOf(used) } })).status).toBe(
      200,
    );

    const retry = cookieOf(await login('admin@trails.local', ADMIN_PASSWORD));
    const reused = await post('/auth/mfa/verify', retry, { code: first.replace('-', '') });
    expect(reused.status).toBe(401);
    expect((await json<{ error: { code: string } }>(reused)).error.code).toBe('invalid_code');

    const second = await post('/auth/mfa/verify', retry, { code: op.codes[1] });
    expect(second.status).toBe(200);
  });

  it('counts wrong recovery codes toward the same lockout', async () => {
    const op = await operator();
    const session = cookieOf(await login('admin@trails.local', ADMIN_PASSWORD));
    for (let i = 0; i < 5; i++) {
      expect((await post('/auth/mfa/verify', session, { code: 'AAAAA-AAAAA' })).status).toBe(401);
    }
    expect((await post('/auth/mfa/verify', session, { code: op.codes[0] })).status).toBe(429);
  });

  it('writes an audit row when a workspace admin uses a code', async () => {
    const op = await operator();
    const { ada } = await workspaceAdmin(op);
    const session = cookieOf(await login('ada@acme.example', 'a long new password'));
    const used = await post('/auth/mfa/verify', session, { code: ada.codes[0] });
    expect(used.status).toBe(200);
    const rows = await events();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'mfa_recovery_used',
      actorEmail: 'ada@acme.example',
      detail: '9 codes left',
    });
  });

  it('regenerates the set and retires the old codes', async () => {
    const op = await operator();
    const made = await post('/auth/mfa/recovery-codes', op.cookie);
    expect(made.status).toBe(200);
    const { recovery_codes } = await json<{ recovery_codes: string[] }>(made);
    expect(recovery_codes).toHaveLength(10);
    expect(recovery_codes).not.toContain(op.codes[0]);

    const session = cookieOf(await login('admin@trails.local', ADMIN_PASSWORD));
    expect((await post('/auth/mfa/verify', session, { code: op.codes[0] })).status).toBe(401);
    expect((await post('/auth/mfa/verify', session, { code: recovery_codes[0] })).status).toBe(200);
  });

  it('refuses to regenerate before the second factor is confirmed', async () => {
    await operator();
    const pending = cookieOf(await login('admin@trails.local', ADMIN_PASSWORD));
    const res = await post('/auth/mfa/recovery-codes', pending);
    expect(res.status).toBe(401);
  });

  it('audits a regeneration by a workspace admin', async () => {
    const op = await operator();
    const { ada } = await workspaceAdmin(op);
    expect((await post('/auth/mfa/recovery-codes', ada.cookie)).status).toBe(200);
    expect((await events()).map((row) => row.action)).toEqual(['mfa_recovery_regenerated']);
  });
});

describe('second factor reset', () => {
  const BOLA_PASSWORD = 'bola long password';

  async function teammate(adaCookie: string) {
    const invited = await json<{ id: string; one_time_password: string }>(
      await post('/team', adaCookie, {
        name: 'Bola Ade',
        email: 'bola@acme.example',
        staff_id: '777123',
        role: 'admin',
      }),
    );
    const enrolled = await enrol('bola@acme.example', invited.one_time_password);
    const changed = await post('/auth/password', enrolled.cookie, {
      current_password: invited.one_time_password,
      new_password: BOLA_PASSWORD,
    });
    expect(changed.status).toBe(204);
    return { id: invited.id, bola: { ...enrolled, cookie: cookieOf(changed) } };
  }

  it('lets an admin reset a teammate, ends their session and forces re-enrolment', async () => {
    const op = await operator();
    const { ada } = await workspaceAdmin(op);
    const { id, bola } = await teammate(ada.cookie);
    expect((await send('/team', { headers: { cookie: bola.cookie } })).status).toBe(200);

    const reset = await post(`/team/${id}/mfa-reset`, ada.cookie, { reason: 'Lost phone' });
    expect(reset.status).toBe(200);
    expect(await json(reset)).toMatchObject({ email: 'bola@acme.example' });

    const ended = await send('/team', { headers: { cookie: bola.cookie } });
    expect(ended.status).toBe(401);
    expect((await json<{ error: { code: string } }>(ended)).error.code).toBe('session_ended');

    expect((await db.select().from(mfaFactors)).map((row) => row.accountEmail)).not.toContain(
      'bola@acme.example',
    );
    const next = await login('bola@acme.example', BOLA_PASSWORD);
    expect((await json<{ mfa: string }>(next)).mfa).toBe('enroll');

    const audit = (await events()).find((row) => row.action === 'mfa_reset');
    expect(audit).toMatchObject({
      actorEmail: 'ada@acme.example',
      targetEmail: 'bola@acme.example',
      detail: 'Lost phone',
    });
  });

  it('refuses a self reset, a missing reason and a person with no factor', async () => {
    const op = await operator();
    const { ada } = await workspaceAdmin(op);
    const team = await json<{ id: string; email: string }[]>(
      await send('/team', { headers: { cookie: ada.cookie } }),
    );
    const self = team.find((m) => m.email === 'ada@acme.example');
    expect((await post(`/team/${self?.id}/mfa-reset`, ada.cookie, { reason: 'x1y' })).status).toBe(
      409,
    );
    expect((await post(`/team/${self?.id}/mfa-reset`, ada.cookie, { reason: '' })).status).toBe(
      400,
    );
    const invited = await json<{ id: string }>(
      await post('/team', ada.cookie, {
        name: 'Chi Eze',
        email: 'chi@acme.example',
        staff_id: '888123',
        role: 'analyst',
      }),
    );
    const none = await post(`/team/${invited.id}/mfa-reset`, ada.cookie, { reason: 'Check' });
    expect(none.status).toBe(409);
    expect((await json<{ error: { code: string } }>(none)).error.code).toBe('not_enrolled');
  });

  it('lets a platform operator reset a workspace admin and only an admin of that workspace', async () => {
    const op = await operator();
    const { tenantId, ada } = await workspaceAdmin(op);
    const wrong = await post(`/platform/tenants/${tenantId}/admin-mfa-reset`, op.cookie, {
      email: 'nobody@acme.example',
      reason: 'Lost phone',
    });
    expect(wrong.status).toBe(404);

    const reset = await post(`/platform/tenants/${tenantId}/admin-mfa-reset`, op.cookie, {
      email: 'ada@acme.example',
      reason: 'Lost phone and codes',
    });
    expect(reset.status).toBe(200);
    expect((await send('/team', { headers: { cookie: ada.cookie } })).status).toBe(401);
    const audit = (await events()).find((row) => row.action === 'mfa_reset');
    expect(audit).toMatchObject({
      actorEmail: 'admin@trails.local',
      targetEmail: 'ada@acme.example',
    });
  });

  it('keeps the reset endpoints away from a workspace admin on the platform plane', async () => {
    const op = await operator();
    const { tenantId, ada } = await workspaceAdmin(op);
    const res = await post(`/platform/tenants/${tenantId}/admin-mfa-reset`, ada.cookie, {
      email: 'ada@acme.example',
      reason: 'Nope',
    });
    expect(res.status).toBe(403);
  });
});
