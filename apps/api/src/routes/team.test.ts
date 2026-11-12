import { DEMO_SCOPE } from '../db/scope';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import type { AppEnv } from '../env';
import { staff } from '../db/schema';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';

const NOW = Date.UTC(2026, 9, 10, 12);
let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];

const people = [
  {
    id: 'usr_ada',
    staffId: '100001',
    name: 'Ada Admin',
    email: 'ada@bank.example',
    role: 'admin',
    status: 'active',
    lastSignInAt: NOW,
  },
  {
    id: 'usr_chi',
    staffId: '100002',
    name: 'Chidi Admin',
    email: 'chidi@bank.example',
    role: 'admin',
    status: 'active',
    lastSignInAt: NOW,
  },
  {
    id: 'usr_tun',
    staffId: '100003',
    name: 'Tunde Analyst',
    email: 'tunde@bank.example',
    role: 'analyst',
    status: 'active',
    lastSignInAt: NOW,
  },
  {
    id: 'usr_fun',
    staffId: '100004',
    name: 'Funmi Viewer',
    email: 'funmi@bank.example',
    role: 'viewer',
    status: 'active',
    lastSignInAt: NOW,
  },
  {
    id: 'usr_kun',
    staffId: '100005',
    name: 'Kunle Suspended',
    email: 'kunle@bank.example',
    role: 'analyst',
    status: 'suspended',
    lastSignInAt: NOW - 1000,
  },
  {
    id: 'usr_zai',
    staffId: '100006',
    name: 'Zainab Invited',
    email: 'zainab@bank.example',
    role: 'analyst',
    status: 'invited',
    lastSignInAt: null,
  },
  {
    id: 'usr_new',
    staffId: '100007',
    name: 'Never Signed In',
    email: 'never@bank.example',
    role: 'viewer',
    status: 'suspended',
    lastSignInAt: null,
  },
] as const;

beforeEach(async () => {
  ({ db, sqlite } = createTestDb());
  await db
    .insert(staff)
    .values(people.map((p) => ({ ...p, invitedBy: null, createdAt: NOW - 1000 })));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

function call(method: string, path: string, body?: unknown, as = '100001') {
  const env = {
    AUTH_MODE: 'dev',
    CACHE: createFakeKv().kv,
    EVIDENCE: createFakeR2().bucket,
    AI_PROFILES: '[]',
  } as unknown as AppEnv;
  return createApp({ db }).request(
    `/api/v1${path}`,
    {
      method,
      headers: { 'content-type': 'application/json', 'x-dev-user': as },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  );
}

const json = async (res: Response) => JSON.parse(await res.text());
const events = () =>
  sqlite
    .prepare(
      'select actor_email, action, target_email, detail from access_events order by created_at, id',
    )
    .all() as {
    actor_email: string;
    action: string;
    target_email: string;
    detail: string | null;
  }[];

describe('GET /team', () => {
  it('lists everyone, active first, then invited, then suspended, each by name', async () => {
    const body = await json(await call('GET', '/team'));
    expect(body.map((m: { name: string }) => m.name)).toEqual([
      'Ada Admin',
      'Chidi Admin',
      'Funmi Viewer',
      'Tunde Analyst',
      'Zainab Invited',
      'Kunle Suspended',
      'Never Signed In',
    ]);
    expect(body[0]).toEqual({
      id: 'usr_ada',
      staff_id: '100001',
      name: 'Ada Admin',
      email: 'ada@bank.example',
      role: 'admin',
      status: 'active',
      invited_by: null,
      created_at: NOW - 1000,
      last_sign_in_at: expect.any(Number),
    });
  });

  it.each(['100003', '100004'])('is for admins only (%s gets 403)', async (as) => {
    expect((await call('GET', '/team', undefined, as)).status).toBe(403);
    expect((await call('POST', '/team', {}, as)).status).toBe(403);
    expect((await call('PATCH', '/team/usr_fun', { role: 'admin' }, as)).status).toBe(403);
  });
});

describe('POST /team', () => {
  const valid = {
    name: '  Bola Ade  ',
    email: ' Bola.Ade@Bank.example ',
    staff_id: '200200',
    role: 'analyst',
  };

  it('invites someone, normalising the email and recording who and why', async () => {
    const res = await call('POST', '/team', valid);
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({
      name: 'Bola Ade',
      email: 'bola.ade@bank.example',
      staff_id: '200200',
      role: 'analyst',
      status: 'invited',
      invited_by: 'ada@bank.example',
      last_sign_in_at: null,
    });
    expect(events()).toEqual([
      {
        actor_email: 'ada@bank.example',
        action: 'invited',
        target_email: 'bola.ade@bank.example',
        detail: 'Invited as analyst',
      },
    ]);
  });

  it('refuses a duplicate email or staff ID and writes nothing', async () => {
    const mail = await call('POST', '/team', { ...valid, email: 'TUNDE@bank.example' });
    expect(mail.status).toBe(409);
    expect(await json(mail)).toMatchObject({
      error: {
        code: 'duplicate',
        message: 'Someone with that email is already on the team.',
        details: { field: 'email' },
      },
    });
    const id = await call('POST', '/team', { ...valid, staff_id: '100003' });
    expect(id.status).toBe(409);
    expect(await json(id)).toMatchObject({ error: { details: { field: 'staff_id' } } });
    expect(events()).toEqual([]);
    expect((sqlite.prepare('select count(*) as n from staff').get() as { n: number }).n).toBe(7);
  });

  it.each([
    [{ name: 'A' }, 'name'],
    [{ email: 'not-an-email' }, 'email'],
    [{ staff_id: '123' }, 'staff_id'],
    [{ staff_id: '123456789' }, 'staff_id'],
    [{ staff_id: 'ABCD12' }, 'staff_id'],
    [{ role: 'owner' }, 'role'],
  ])('validates %j', async (override, field) => {
    const res = await call('POST', '/team', { ...valid, ...override });
    expect(res.status).toBe(400);
    expect(JSON.stringify(await json(res))).toContain(field);
  });

  it('lets the invited person sign in, which activates them', async () => {
    await call('POST', '/team', valid);
    const res = await call('GET', '/me', undefined, '200200');
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ email: 'bola.ade@bank.example', role: 'analyst' });
    const row = sqlite.prepare(`select status from staff where staff_id = '200200'`).get();
    expect(row).toEqual({ status: 'active' });
  });
});

describe('PATCH /team/{id}: roles', () => {
  it('changes a role and records the before and after', async () => {
    const res = await call('PATCH', '/team/usr_tun', { role: 'viewer' });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ id: 'usr_tun', role: 'viewer' });
    expect(events()).toEqual([
      {
        actor_email: 'ada@bank.example',
        action: 'role_changed',
        target_email: 'tunde@bank.example',
        detail: 'analyst to viewer',
      },
    ]);
  });

  it('applies to the person immediately', async () => {
    await call('PATCH', '/team/usr_tun', { role: 'viewer' });
    const me = await json(await call('GET', '/me', undefined, '100003'));
    expect(me.role).toBe('viewer');
    expect(
      (
        await call(
          'POST',
          '/cases/cas_x/override',
          { outcome: 'approve', reason: 'x'.repeat(12) },
          '100003',
        )
      ).status,
    ).toBe(403);
  });

  it('does nothing when the role is unchanged', async () => {
    const res = await call('PATCH', '/team/usr_tun', { role: 'analyst' });
    expect(res.status).toBe(200);
    expect(events()).toEqual([]);
  });

  it('stops admins changing their own role', async () => {
    const res = await call('PATCH', '/team/usr_ada', { role: 'analyst' });
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ error: { code: 'self_change' } });
    expect(events()).toEqual([]);
  });
});

describe('last active admin safety net', () => {
  it('refuses to demote or suspend the only active admin, whoever asks', async () => {
    sqlite.prepare(`update staff set status = 'suspended' where id = 'usr_chi'`).run();
    const { changeRole, changeStatus } = await import('../services/team');
    await expect(
      changeRole(db, DEMO_SCOPE, 'someone-else@bank.example', 'usr_ada', 'viewer'),
    ).rejects.toMatchObject({
      status: 409,
      code: 'last_admin',
    });
    await expect(
      changeStatus(db, DEMO_SCOPE, 'someone-else@bank.example', 'usr_ada', 'suspended'),
    ).rejects.toMatchObject({ status: 409, code: 'last_admin' });
    expect(events()).toEqual([]);
    expect(sqlite.prepare(`select role, status from staff where id = 'usr_ada'`).get()).toEqual({
      role: 'admin',
      status: 'active',
    });
  });

  it('allows it while another admin is still active', async () => {
    const { changeRole } = await import('../services/team');
    const result = await changeRole(
      db,
      DEMO_SCOPE,
      'someone-else@bank.example',
      'usr_ada',
      'viewer',
    );
    expect(result.role).toBe('viewer');
  });
});

describe('PATCH /team/{id}: status', () => {
  it('suspends someone, records it, and blocks their next request', async () => {
    const res = await call('PATCH', '/team/usr_tun', { status: 'suspended' });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ status: 'suspended' });
    expect(events()).toEqual([
      {
        actor_email: 'ada@bank.example',
        action: 'suspended',
        target_email: 'tunde@bank.example',
        detail: null,
      },
    ]);
    const blocked = await call('GET', '/me', undefined, '100003');
    expect(blocked.status).toBe(403);
    expect(await json(blocked)).toMatchObject({ error: { code: 'suspended' } });
  });

  it('is a no-op for someone already suspended', async () => {
    expect((await call('PATCH', '/team/usr_kun', { status: 'suspended' })).status).toBe(200);
    expect(events()).toEqual([]);
  });

  it('stops admins suspending themselves', async () => {
    const res = await call('PATCH', '/team/usr_ada', { status: 'suspended' });
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ error: { code: 'self_change' } });
  });

  it('reinstates to active if they had signed in, otherwise back to invited', async () => {
    const back = await json(await call('PATCH', '/team/usr_kun', { status: 'active' }));
    expect(back.status).toBe('active');
    const fresh = await json(await call('PATCH', '/team/usr_new', { status: 'active' }));
    expect(fresh.status).toBe('invited');
    expect(events().map((e) => e.action)).toEqual(['reinstated', 'reinstated']);
  });

  it('is a no-op to reinstate someone who is not suspended', async () => {
    const res = await call('PATCH', '/team/usr_tun', { status: 'active' });
    expect(res.status).toBe(200);
    expect(events()).toEqual([]);
  });

  it('returns 404 for unknown people and 400 for bad bodies', async () => {
    expect((await call('PATCH', '/team/usr_nobody', { role: 'viewer' })).status).toBe(404);
    expect((await call('PATCH', '/team/usr_tun', {})).status).toBe(400);
    expect(
      (await call('PATCH', '/team/usr_tun', { role: 'viewer', status: 'suspended' })).status,
    ).toBe(400);
    expect((await call('PATCH', '/team/usr_tun', { status: 'invited' })).status).toBe(400);
    expect((await call('PATCH', '/team/usr_tun', { role: 'owner' })).status).toBe(400);
  });
});

describe('GET /audit/access', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function at(ms: number) {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(ms);
  }

  it('lists access changes newest first for anyone who can view the audit log', async () => {
    at(NOW);
    await call('POST', '/team', {
      name: 'Bola Ade',
      email: 'bola@bank.example',
      staff_id: '200200',
      role: 'viewer',
    });
    at(NOW + 5000);
    await call('PATCH', '/team/usr_tun', { role: 'viewer' });
    vi.useRealTimers();

    const body = await json(await call('GET', '/audit/access', undefined, '100004'));
    expect(body).toMatchObject({ total: 2, page: 1, pageSize: 25 });
    expect(body.items.map((e: { action: string }) => e.action)).toEqual([
      'role_changed',
      'invited',
    ]);
    expect(body.items[0]).toEqual({
      id: expect.stringMatching(/^acc_/),
      actor_email: 'ada@bank.example',
      action: 'role_changed',
      target_email: 'tunde@bank.example',
      detail: 'analyst to viewer',
      created_at: NOW + 5000,
    });
  });

  it('paginates and validates bounds', async () => {
    for (let i = 0; i < 3; i++) {
      at(NOW + i * 1000);
      await call('POST', '/team', {
        name: `Person ${i}`,
        email: `p${i}@bank.example`,
        staff_id: `30000${i}`,
        role: 'viewer',
      });
    }
    vi.useRealTimers();
    const page = await json(await call('GET', '/audit/access?pageSize=2&page=2'));
    expect(page.items).toHaveLength(1);
    expect(page.items[0].target_email).toBe('p0@bank.example');
    expect(page.total).toBe(3);
    expect((await call('GET', '/audit/access?page=0')).status).toBe(400);
  });
});
