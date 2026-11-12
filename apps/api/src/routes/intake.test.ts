import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import type { AppEnv } from '../env';
import { staff } from '../db/schema';
import { signBody } from '../services/intakeEndpoints';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';

const NOW = Date.UTC(2026, 9, 10, 12);
const MASTER = 'a-master-key-that-is-at-least-32-characters-long';
let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];
let enqueued: string[];

beforeEach(async () => {
  ({ db, sqlite } = createTestDb());
  enqueued = [];
  sqlite
    .prepare(
      `insert into workspaces (id, name, slug, created_at, updated_at) values ('ws_other', 'Other', 'other', 1, 1)`,
    )
    .run();
  await db.insert(staff).values([
    {
      id: 'usr_ada',
      workspaceId: 'ws_demo',
      staffId: '830001',
      name: 'Ada',
      email: 'ada@bank.example',
      role: 'admin',
      status: 'active',
      createdAt: NOW,
      lastSignInAt: NOW,
    },
    {
      id: 'usr_tun',
      workspaceId: 'ws_demo',
      staffId: '830002',
      name: 'Tunde',
      email: 'tunde@bank.example',
      role: 'analyst',
      status: 'active',
      createdAt: NOW,
      lastSignInAt: NOW,
    },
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
  options: {
    body?: unknown;
    raw?: string;
    as?: string;
    headers?: Record<string, string>;
    master?: string | null;
  } = {},
) {
  const env = {
    AUTH_MODE: 'dev',
    CACHE: createFakeKv().kv,
    EVIDENCE: createFakeR2().bucket,
    AI_PROFILES: '[]',
    ...(options.master === null ? {} : { SECRETS_MASTER_KEY: options.master ?? MASTER }),
  } as unknown as AppEnv;
  return createApp({
    db,
    enqueueCase: async (id) => void enqueued.push(id),
  }).request(
    `/api/v1${path}`,
    {
      method,
      headers: {
        'content-type': 'application/json',
        ...(options.as ? { 'x-dev-user': options.as } : {}),
        ...options.headers,
      },
      ...(options.raw !== undefined
        ? { body: options.raw }
        : options.body === undefined
          ? {}
          : { body: JSON.stringify(options.body) }),
    },
    env,
  );
}

const json = async (res: Response) => JSON.parse(await res.text());

async function seedCaseType() {
  await call('POST', '/tools', {
    as: '830001',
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
    as: '830001',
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

const mapping = [
  { target: 'reference', path: 'data.reference' },
  { target: 'amount_minor', path: 'data.amount' },
  { target: 'channel', path: 'data.channel', default: 'card' },
  { target: 'note', path: 'data.message' },
];

const provider = (overrides: Record<string, unknown> = {}) => ({
  event: 'dispute.created',
  id: 'evt_1001',
  data: { reference: 'ref_77', amount: '250000', message: 'Charged twice', ...overrides },
});

async function endpoint(extra: Record<string, unknown> = {}) {
  const res = await call('POST', '/intake-endpoints', {
    as: '830001',
    body: {
      name: 'Provider disputes',
      case_type: 'card-refund',
      mapping,
      idempotency_path: 'id',
      event_filter: { path: 'event', equals: 'dispute.created' },
      ...extra,
    },
  });
  return { res, body: await json(res) };
}

async function deliver(id: string, secret: string, payload: unknown, signature?: string) {
  const raw = JSON.stringify(payload);
  return call('POST', `/intake/${id}`, {
    raw,
    headers: { 'x-trails-signature': signature ?? (await signBody(secret, raw)) },
  });
}

describe('intake endpoints', () => {
  beforeEach(seedCaseType);

  it('creates an endpoint, shows the secret once and stores it sealed', async () => {
    const { res, body } = await endpoint();
    expect(res.status).toBe(201);
    expect(body.signing_secret).toMatch(/^whsec_[0-9a-f]{64}$/);
    expect(body.endpoint.url).toBe(`/api/v1/intake/${body.endpoint.id}`);
    const row = sqlite.prepare('select * from intake_endpoints').get() as Record<string, unknown>;
    expect(JSON.stringify(row)).not.toContain(body.signing_secret);
    const list = await json(await call('GET', '/intake-endpoints', { as: '830001' }));
    expect(JSON.stringify(list)).not.toContain(body.signing_secret);
    expect(list.items).toHaveLength(1);
  });

  it('refuses unknown targets, duplicate names, non-admins and missing secret storage', async () => {
    expect((await endpoint({ mapping: [{ target: 'nope', path: 'a' }] })).res.status).toBe(400);
    await endpoint();
    expect((await endpoint()).res.status).toBe(409);
    const analyst = await call('POST', '/intake-endpoints', {
      as: '830002',
      body: { name: 'Other', case_type: 'card-refund', mapping },
    });
    expect(analyst.status).toBe(403);
    const noKey = await call('POST', '/intake-endpoints', {
      as: '830001',
      master: null,
      body: { name: 'Third', case_type: 'card-refund', mapping },
    });
    expect(noKey.status).toBe(503);
  });

  it('previews a mapping without creating a case', async () => {
    const res = await call('POST', '/intake-endpoints/preview', {
      as: '830001',
      body: { case_type: 'card-refund', mapping, payload: provider() },
    });
    const body = await json(res);
    expect(body.errors).toEqual([]);
    expect(body.intake).toEqual({
      reference: 'ref_77',
      amount_minor: 250000,
      channel: 'card',
      note: 'Charged twice',
    });
    const bad = await json(
      await call('POST', '/intake-endpoints/preview', {
        as: '830001',
        body: { case_type: 'card-refund', mapping, payload: { data: {} } },
      }),
    );
    expect(bad.errors.map((e: { field: string }) => e.field)).toEqual(
      expect.arrayContaining(['reference', 'amount_minor']),
    );
    expect(sqlite.prepare('select count(*) as n from cases').get()).toEqual({ n: 0 });
  });
});

describe('provider webhook', () => {
  beforeEach(seedCaseType);

  it('creates a case from a signed provider payload with no code', async () => {
    const { body } = await endpoint();
    const res = await deliver(body.endpoint.id, body.signing_secret, provider());
    expect(res.status).toBe(201);
    const created = await json(res);
    expect(created).toMatchObject({ state: 'queued', created: true });
    expect(enqueued).toEqual([created.id]);
    const row = sqlite.prepare('select * from cases').get() as Record<string, unknown>;
    expect(row).toMatchObject({
      amount_minor: 250000,
      external_ref: 'ref_77',
      workspace_id: 'ws_demo',
    });
    expect(JSON.parse(row.intake_json as string)).toMatchObject({
      reference: 'ref_77',
      channel: 'card',
    });
  });

  it('answers a redelivery with the same case', async () => {
    const { body } = await endpoint();
    const a = await deliver(body.endpoint.id, body.signing_secret, provider());
    const b = await deliver(body.endpoint.id, body.signing_secret, provider());
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(sqlite.prepare('select count(*) as n from cases').get()).toEqual({ n: 1 });
    expect(enqueued).toHaveLength(1);
  });

  it('dedupes by body when there is no idempotency path', async () => {
    const { body } = await endpoint({ idempotency_path: undefined });
    await deliver(body.endpoint.id, body.signing_secret, provider());
    await deliver(body.endpoint.id, body.signing_secret, provider());
    expect(sqlite.prepare('select count(*) as n from cases').get()).toEqual({ n: 1 });
    await deliver(body.endpoint.id, body.signing_secret, provider({ reference: 'ref_78' }));
    expect(sqlite.prepare('select count(*) as n from cases').get()).toEqual({ n: 2 });
  });

  it('rejects bad or missing signatures and unknown endpoints', async () => {
    const { body } = await endpoint();
    const raw = JSON.stringify(provider());
    expect((await call('POST', `/intake/${body.endpoint.id}`, { raw })).status).toBe(401);
    expect(
      (await deliver(body.endpoint.id, body.signing_secret, provider(), 'sha256=' + '0'.repeat(64)))
        .status,
    ).toBe(401);
    expect((await deliver(body.endpoint.id, 'whsec_wrong', provider())).status).toBe(401);
    const tampered = await call('POST', `/intake/${body.endpoint.id}`, {
      raw: raw.replace('ref_77', 'ref_99'),
      headers: { 'x-trails-signature': await signBody(body.signing_secret, raw) },
    });
    expect(tampered.status).toBe(401);
    expect((await deliver('ine_missing', body.signing_secret, provider())).status).toBe(404);
    expect(sqlite.prepare('select count(*) as n from cases').get()).toEqual({ n: 0 });
  });

  it('ignores events that do not match the filter and rejects payloads that do not map', async () => {
    const { body } = await endpoint();
    const ignored = await deliver(body.endpoint.id, body.signing_secret, {
      ...provider(),
      event: 'dispute.closed',
    });
    expect(ignored.status).toBe(202);
    expect(sqlite.prepare('select count(*) as n from cases').get()).toEqual({ n: 0 });

    const bad = await deliver(body.endpoint.id, body.signing_secret, {
      event: 'dispute.created',
      id: 'evt_2',
      data: { reference: '../../x', amount: 'lots' },
    });
    expect(bad.status).toBe(400);
    expect(sqlite.prepare('select count(*) as n from cases').get()).toEqual({ n: 0 });
  });

  it('applies transforms and joins before validation', async () => {
    const res = await call('POST', '/intake-endpoints/preview', {
      as: '830001',
      body: {
        case_type: 'card-refund',
        mapping: [
          { target: 'reference', path: 'data.reference', transform: 'lowercase' },
          { target: 'amount_minor', path: 'data.amount', transform: 'number' },
          { target: 'channel', path: 'data.channel', transform: 'trim' },
          { target: 'note', path: 'data.message', join: { path: 'data.extra', separator: ' / ' } },
        ],
        payload: {
          data: {
            reference: 'REF_77',
            amount: '250,000',
            channel: ' card ',
            message: 'A',
            extra: 'B',
          },
        },
      },
    });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({
      intake: { reference: 'ref_77', amount_minor: 250000, channel: 'card', note: 'A / B' },
      errors: [],
    });
    const bad = await call('POST', '/intake-endpoints/preview', {
      as: '830001',
      body: {
        case_type: 'card-refund',
        mapping: [{ target: 'reference', path: 'data.reference', transform: 'shout' }],
        payload: {},
      },
    });
    expect(bad.status).toBe(400);
  });

  it('routes payloads on one URL to different case types', async () => {
    const second = await call('POST', '/case-types', {
      as: '830001',
      body: {
        definition: {
          key: 'card-chargeback',
          name: 'Card chargeback',
          instructions: 'Check the payment status and answer the chargeback.',
          sla_hours: 24,
          intake: {
            fields: [
              { key: 'reference', label: 'Reference', type: 'string', pattern: '[a-z_0-9]+' },
              { key: 'amount_minor', label: 'Amount', type: 'money_minor' },
            ],
            amount_field: 'amount_minor',
            reference_field: 'reference',
          },
          tools: [{ name: 'check_payment' }],
          outcomes: [
            { key: 'accept', label: 'Accept', auto_eligible: false },
            { key: 'send_to_agent', label: 'Agent review', auto_eligible: false },
          ],
        },
      },
    });
    expect(second.status).toBe(201);
    const { res, body } = await endpoint({
      name: 'Routed',
      routes: [
        {
          path: 'data.kind',
          equals: 'chargeback',
          case_type: 'card-chargeback',
          mapping: [
            { target: 'reference', path: 'data.reference' },
            { target: 'amount_minor', path: 'data.amount' },
          ],
        },
      ],
    });
    expect(res.status).toBe(201);
    expect(body.endpoint.routes).toHaveLength(1);

    const refund = await deliver(body.endpoint.id, body.signing_secret, provider());
    const chargeback = await deliver(body.endpoint.id, body.signing_secret, {
      ...provider({ kind: 'chargeback', reference: 'ref_78' }),
      id: 'evt_1002',
    });
    expect(refund.status).toBe(201);
    expect(chargeback.status).toBe(201);
    const types = sqlite
      .prepare(
        'select ct.key as key from cases c join case_types ct on ct.id = c.case_type_id order by ct.key',
      )
      .all() as { key: string }[];
    expect(types.map((row) => row.key)).toEqual(['card-chargeback', 'card-refund']);

    const unknown = await endpoint({
      name: 'Broken routes',
      routes: [{ path: 'data.kind', equals: 'x', case_type: 'nope' }],
    });
    expect(unknown.res.status).toBe(404);
  });

  it('needs no staff sign-in but does not accept a staff session in place of a signature', async () => {
    const { body } = await endpoint();
    const raw = JSON.stringify(provider());
    const res = await call('POST', `/intake/${body.endpoint.id}`, { raw, as: '830001' });
    expect(res.status).toBe(401);
  });
});

describe('CSV import', () => {
  beforeEach(seedCaseType);

  const csv = [
    'reference,amount_minor,channel,note',
    'ref_1,100000,card,"Charged, twice"',
    'ref_2,250000,ussd,',
    'ref_3,abc,card,bad amount',
    'ref_1,100000,card,"Charged, twice"',
    'ref_4,5000,cheque,bad channel',
  ].join('\n');

  it('creates cases for valid rows, counts repeats and reports rejected rows', async () => {
    const res = await call('POST', '/cases/import-csv', {
      as: '830001',
      body: { case_type: 'card-refund', csv },
    });
    expect(res.status).toBe(200);
    const result = await json(res);
    expect(result.created).toBe(2);
    expect(result.duplicates).toBe(1);
    expect(result.rejected.map((r: { row: number }) => r.row)).toEqual([4, 6]);
    expect(sqlite.prepare('select count(*) as n from cases').get()).toEqual({ n: 2 });
    expect(enqueued).toHaveLength(2);
    const notes = sqlite.prepare('select intake_json from cases').all() as {
      intake_json: string;
    }[];
    expect(notes.some((n) => n.intake_json.includes('Charged, twice'))).toBe(true);
  });

  it('is safe to run twice and supports renamed columns', async () => {
    await call('POST', '/cases/import-csv', {
      as: '830001',
      body: { case_type: 'card-refund', csv },
    });
    const again = await json(
      await call('POST', '/cases/import-csv', {
        as: '830001',
        body: { case_type: 'card-refund', csv },
      }),
    );
    expect(again.created).toBe(0);
    expect(again.duplicates).toBe(3);

    const renamed = await json(
      await call('POST', '/cases/import-csv', {
        as: '830001',
        body: {
          case_type: 'card-refund',
          csv: 'Ref,Amt,Chan\nref_9,700,card',
          column_map: { reference: 'Ref', amount_minor: 'Amt', channel: 'Chan' },
        },
      }),
    );
    expect(renamed).toMatchObject({ created: 1, duplicates: 0, rejected: [] });
  });

  it('refuses analysts and unknown case types', async () => {
    expect(
      (
        await call('POST', '/cases/import-csv', {
          as: '830002',
          body: { case_type: 'card-refund', csv },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call('POST', '/cases/import-csv', {
          as: '830001',
          body: { case_type: 'nope-type', csv },
        })
      ).status,
    ).toBe(404);
  });
});
