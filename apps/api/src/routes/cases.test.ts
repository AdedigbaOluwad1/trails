import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import type { AppEnv } from '../env';
import { staff } from '../db/schema';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';

const NOW = Date.UTC(2026, 9, 10, 12);
let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];

const person = (id: string, staffId: string, role: string, workspaceId = 'ws_demo') => ({
  id,
  workspaceId,
  staffId,
  name: id,
  email: `${id}@bank.example`,
  role: role as 'admin',
  status: 'active' as const,
  createdAt: NOW,
  lastSignInAt: NOW,
});

beforeEach(async () => {
  ({ db, sqlite } = createTestDb());
  sqlite
    .prepare(
      `insert into workspaces (id, name, slug, created_at, updated_at) values ('ws_other', 'Other', 'other', 1, 1)`,
    )
    .run();
  await db
    .insert(staff)
    .values([
      person('ada', '810001', 'admin'),
      person('tunde', '810002', 'analyst'),
      person('oth', '820001', 'admin', 'ws_other'),
    ]);
  sqlite
    .prepare(
      `insert into connections (id, workspace_id, name, base_url, allowed_hosts_json, auth_type, created_at, updated_at) values ('con_a', 'ws_demo', 'cards', 'https://api.cards.example', '["api.cards.example"]', 'none', 1, 1)`,
    )
    .run();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

function call(
  method: string,
  path: string,
  options: { body?: unknown; as?: string; headers?: Record<string, string> } = {},
) {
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
      headers: {
        'content-type': 'application/json',
        ...(options.as ? { 'x-dev-user': options.as } : {}),
        ...options.headers,
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    },
    env,
  );
}

const json = async (res: Response) => JSON.parse(await res.text());

async function seedCaseType(as = '810001') {
  await call('POST', '/tools', {
    as,
    body: {
      definition: {
        name: 'check_payment',
        description: 'Checks the status of a card payment.',
        connection: 'cards',
        request: { method: 'GET', path: '/payments/{reference}' },
        inputs: {
          reference: { type: 'string', pattern: '[a-z_0-9]+', bind: { from: 'case.reference' } },
        },
        response: {
          example: { status: 'failed' },
          fields: [{ path: 'status', meaning: 'Status' }],
        },
      },
    },
  });
  const res = await call('POST', '/case-types', {
    as,
    body: {
      definition: {
        key: 'card-refund',
        name: 'Card refund',
        instructions: 'Check the payment status and decide whether to refund the customer.',
        sla_hours: 48,
        intake: {
          fields: [
            { key: 'reference', label: 'Reference', type: 'string', pattern: '[a-z_0-9]+' },
            { key: 'amount_minor', label: 'Amount', type: 'money_minor' },
            { key: 'channel', label: 'Channel', type: 'enum', enum: ['card', 'ussd'] },
            { key: 'note', label: 'Note', type: 'string', required: false, free_text: true },
          ],
          amount_field: 'amount_minor',
          reference_field: 'reference',
        },
        tools: [{ name: 'check_payment' }],
        outcomes: [
          { key: 'refund_customer', label: 'Refund', auto_eligible: true },
          { key: 'send_to_agent', label: 'Agent review', auto_eligible: false },
        ],
      },
    },
  });
  expect(res.status).toBe(201);
}

async function newKey(as = '810001') {
  const res = await call('POST', '/settings/api-keys', { as, body: { name: 'Core banking' } });
  expect(res.status).toBe(201);
  return json(res);
}

const intake = (overrides: Record<string, unknown> = {}) => ({
  reference: 'ref_1',
  amount_minor: 250000,
  channel: 'card',
  ...overrides,
});

const post = (secret: string, key: string, body: unknown) =>
  call('POST', '/cases', {
    headers: { authorization: `Bearer ${secret}`, 'idempotency-key': key },
    body,
  });

describe('API keys', () => {
  it('shows the secret once, stores only a hash, and lists without it', async () => {
    const created = await newKey();
    expect(created.secret).toMatch(/^trk_live_[A-Za-z0-9_-]{40,}$/);
    expect(created.key.key_prefix).toBe(created.secret.slice(0, 15));
    const row = sqlite.prepare('select * from api_keys').get() as Record<string, unknown>;
    expect(JSON.stringify(row)).not.toContain(created.secret);
    expect(row.key_hash).toMatch(/^[0-9a-f]{64}$/);

    const list = await json(await call('GET', '/settings/api-keys', { as: '810001' }));
    expect(JSON.stringify(list)).not.toContain(created.secret);
    expect(list.items).toHaveLength(1);
  });

  it('is admin only and scoped to the workspace', async () => {
    expect(
      (await call('POST', '/settings/api-keys', { as: '810002', body: { name: 'Nope' } })).status,
    ).toBe(403);
    await newKey();
    expect((await json(await call('GET', '/settings/api-keys', { as: '820001' }))).items).toEqual(
      [],
    );
  });

  it('revokes a key, after which it stops working', async () => {
    await seedCaseType();
    const created = await newKey();
    expect(
      (await post(created.secret, 'key-aaaaaaaa', { case_type: 'card-refund', intake: intake() }))
        .status,
    ).toBe(201);
    expect(
      (await call('DELETE', `/settings/api-keys/${created.key.id}`, { as: '810001' })).status,
    ).toBe(204);
    expect(
      (await post(created.secret, 'key-bbbbbbbb', { case_type: 'card-refund', intake: intake() }))
        .status,
    ).toBe(401);
    expect((await call('DELETE', '/settings/api-keys/key_missing', { as: '810001' })).status).toBe(
      404,
    );
  });

  it('is accepted only on case creation', async () => {
    const created = await newKey();
    const res = await call('GET', '/tools', {
      headers: { authorization: `Bearer ${created.secret}` },
    });
    expect(res.status).toBe(401);
  });
});

describe('POST /cases', () => {
  it('creates a queued case with a due date from the case type SLA', async () => {
    await seedCaseType();
    const { secret } = await newKey();
    const res = await post(secret, 'evt-12345678', {
      case_type: 'card-refund',
      intake: intake(),
    });
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body).toMatchObject({ state: 'queued', created: true });
    expect(body.id).toMatch(/^cas_/);
    expect(body.due_at - Date.now()).toBeGreaterThan(47 * 3_600_000);
    const row = sqlite.prepare('select * from cases').get() as Record<string, unknown>;
    expect(row).toMatchObject({
      workspace_id: 'ws_demo',
      amount_minor: 250000,
      external_ref: 'ref_1',
      idempotency_key: 'evt-12345678',
    });
    expect(row.case_type_version_id).toEqual(expect.any(String));
  });

  it('creates one case when the same key is repeated', async () => {
    await seedCaseType();
    const { secret } = await newKey();
    const body = { case_type: 'card-refund', intake: intake() };
    const first = await post(secret, 'evt-12345678', body);
    const second = await post(secret, 'evt-12345678', body);
    const third = await post(secret, 'evt-12345678', body);
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(third.status).toBe(200);
    const a = await json(first);
    const b = await json(second);
    expect(b).toEqual({ ...a, created: false });
    expect(sqlite.prepare('select count(*) as n from cases').get()).toEqual({ n: 1 });
  });

  it('refuses a repeated key with different content', async () => {
    await seedCaseType();
    const { secret } = await newKey();
    await post(secret, 'evt-12345678', { case_type: 'card-refund', intake: intake() });
    const res = await post(secret, 'evt-12345678', {
      case_type: 'card-refund',
      intake: intake({ amount_minor: 1 }),
    });
    expect(res.status).toBe(409);
    expect(sqlite.prepare('select count(*) as n from cases').get()).toEqual({ n: 1 });
  });

  it('needs a valid API key and an idempotency key', async () => {
    await seedCaseType();
    const { secret } = await newKey();
    const body = { case_type: 'card-refund', intake: intake() };
    expect((await post('trk_live_wrong', 'evt-12345678', body)).status).toBe(401);
    expect(
      (await call('POST', '/cases', { body, headers: { authorization: `Bearer ${secret}` } }))
        .status,
    ).toBe(400);
  });

  it('lets signed-in staff open a case without an API key', async () => {
    await seedCaseType();
    const body = { case_type: 'card-refund', intake: intake() };
    const first = await call('POST', '/cases', {
      body,
      as: '810002',
      headers: { 'idempotency-key': 'ui-12345678' },
    });
    expect(first.status).toBe(201);
    const again = await call('POST', '/cases', {
      body,
      as: '810002',
      headers: { 'idempotency-key': 'ui-12345678' },
    });
    expect(again.status).toBe(200);
  });

  it('validates the intake against the case type', async () => {
    await seedCaseType();
    const { secret } = await newKey();
    const send = async (i: Record<string, unknown>, key: string) => {
      const res = await post(secret, key, { case_type: 'card-refund', intake: i });
      return { status: res.status, body: await json(res) };
    };
    const missing = await send({ reference: 'ref_1', channel: 'card' }, 'evt-00000001');
    expect(missing.status).toBe(400);
    expect(missing.body.error.details.problems[0].field).toBe('amount_minor');

    for (const [i, key] of [
      [intake({ amount_minor: 12.5 }), 'evt-00000002'],
      [intake({ amount_minor: -5 }), 'evt-00000003'],
      [intake({ channel: 'cheque' }), 'evt-00000004'],
      [intake({ reference: '../../x' }), 'evt-00000005'],
      [intake({ extra: 'x' }), 'evt-00000006'],
      [intake({ note: 'x'.repeat(501) }), 'evt-00000007'],
    ] as const) {
      expect((await send(i, key)).status, key).toBe(400);
    }
    expect((await send(intake({ note: 'please help' }), 'evt-00000008')).status).toBe(201);
    expect(sqlite.prepare('select count(*) as n from cases').get()).toEqual({ n: 1 });
  });

  it('rejects an unknown case type and keeps workspaces apart', async () => {
    await seedCaseType();
    const mine = await newKey();
    expect(
      (await post(mine.secret, 'evt-12345678', { case_type: 'nope-type', intake: intake() }))
        .status,
    ).toBe(400);
    const other = await newKey('820001');
    expect(
      (await post(other.secret, 'evt-12345678', { case_type: 'card-refund', intake: intake() }))
        .status,
    ).toBe(400);
  });
});
