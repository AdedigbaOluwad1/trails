import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { DEMO_SCOPE } from '../db/scope';
import { fixtureFetch } from '../test/demoFetch';
import { staff } from '../db/schema';
import type { AppEnv } from '../env';
import { generateSeed, seedDatabase } from '../seed';
import { inferFields, parseCurl } from '../services/curlImport';
import { createFakeKv, createTestDb } from '../test/db';

const NOW = Date.UTC(2026, 9, 10, 12);
let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];
let txn: { id: string; customerId: string };

beforeEach(async () => {
  ({ db, sqlite } = createTestDb());
  await seedDatabase(db, { seed: 1, now: NOW });
  await db.insert(staff).values({
    id: 'usr_ada',
    workspaceId: 'ws_demo',
    staffId: '810001',
    name: 'Ada',
    email: 'ada@bank.example',
    role: 'admin',
    status: 'active',
    createdAt: 1,
    lastSignInAt: NOW,
  });
  sqlite
    .prepare(
      `insert into connections (id, workspace_id, name, base_url, allowed_hosts_json, auth_type, created_at, updated_at) values ('con_demo', 'ws_demo', 'demo-bank', 'https://demo-bank.example/v1', '["demo-bank.example"]', 'none', 1, 1)`,
    )
    .run();
  const data = generateSeed({ seed: 1, now: NOW });
  const demo = data.demoCases.find((c) => c.expectedClassifiedType === 'failed_transfer_debit')!;
  txn = data.transactions.find((t) => t.id === demo.transactionId)!;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

function call(method: string, path: string, body?: unknown) {
  return createApp({ db, fetch: fixtureFetch(db, DEMO_SCOPE, () => NOW) }).request(
    `/api/v1${path}`,
    {
      method,
      headers: { 'content-type': 'application/json', 'x-dev-user': '810001' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    { AUTH_MODE: 'dev', CACHE: createFakeKv().kv, AI_PROFILES: '[]' } as unknown as AppEnv,
  );
}

const json = async (res: Response) => JSON.parse(await res.text());

describe('parsing a cURL command', () => {
  it('reads the url and warns that headers are not copied', () => {
    const parsed = parseCurl(
      `curl -H 'Authorization: Bearer abc' "https://api.example/v1/x?y=1" \\\n -s`,
    );
    expect(parsed.url.pathname).toBe('/v1/x');
    expect(parsed.warnings[0]).toMatch(/Headers are not copied/);
  });

  it('refuses anything but GET and anything that is not curl', () => {
    expect(() => parseCurl(`curl -X POST https://a.example/x`)).toThrow(/Only GET/);
    expect(() => parseCurl(`curl -d '{}' https://a.example/x`)).toThrow(/Only GET/);
    expect(() => parseCurl(`wget https://a.example/x`)).toThrow(/start with curl/);
  });

  it('infers typed fields and suggests masks by name', () => {
    const { fields, masks } = inferFields({
      status: 'ok',
      amount: 5000,
      paid: true,
      customer: { email: 'a@b.co', phone: '0801', account_number: '0123456789', full_name: 'Ada' },
      created_at: '2026-01-01',
    });
    expect(fields.find((f) => f.path === 'amount')?.kind).toBe('money_minor');
    expect(fields.find((f) => f.path === 'created_at')?.kind).toBe('timestamp');
    expect(masks.map((m) => [m.path, m.mask])).toEqual([
      ['customer.email', 'email'],
      ['customer.phone', 'phone'],
      ['customer.account_number', 'last4'],
      ['customer.full_name', 'name'],
    ]);
  });

  it('walks arrays and keeps fields whose sample value is null', () => {
    const { fields } = inferFields({
      transaction_id: 'txn_1',
      settled_at: null,
      failure_reason: null,
      entries: [
        { entry_id: 'e1', amount: 100, leg: { side: 'debit', posted_at: '2026-01-01' } },
        { entry_id: 'e2', amount: 200, leg: { side: 'credit', posted_at: '2026-01-02' } },
      ],
      tags: ['a', 'b'],
    });
    expect(fields.map((f) => [f.path, f.kind])).toEqual([
      ['transaction_id', 'identifier'],
      ['settled_at', 'timestamp'],
      ['failure_reason', 'text'],
      ['entries[0].entry_id', 'identifier'],
      ['entries[0].amount', 'money_minor'],
      ['entries[0].leg.side', 'text'],
      ['entries[0].leg.posted_at', 'timestamp'],
      ['tags[0]', 'text'],
    ]);
  });
});

describe('importing a tool from cURL', () => {
  const curl = () =>
    `curl https://demo-bank.example/v1/transactions/${txn.id}/settlement?customer_id=${txn.customerId}`;
  const sample = () => ({ transaction_id: txn.id, customer_id: txn.customerId });

  it('drafts a working tool from a cURL command with no hand-written json', async () => {
    const res = await call('POST', '/tools/import-curl', {
      curl: curl(),
      connection: 'demo-bank',
      sample_input: sample(),
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.draft.request.path).toBe('/transactions/{transaction_id}/settlement');
    expect(body.draft.request.query.customer_id).toEqual({ input: 'customer_id' });
    expect(Object.keys(body.draft.inputs).sort()).toEqual(['customer_id', 'transaction_id']);
    expect(body.draft.response.fields.length).toBeGreaterThan(0);

    const created = await call('POST', '/tools', { definition: body.draft });
    expect(created.status).toBe(201);
    const tool = await json(created);

    const tried = await call('POST', `/tools/${tool.id}/test`, { input: sample() });
    expect(tried.status).toBe(200);
    expect(await json(tried)).toMatchObject({ ok: true, status: 200, error: null });
  });

  it('refuses a url on another host and an unknown connection', async () => {
    const other = await call('POST', '/tools/import-curl', {
      curl: 'curl https://evil.example/v1/x',
      connection: 'demo-bank',
    });
    expect(other.status).toBe(400);
    const missing = await call('POST', '/tools/import-curl', { curl: curl(), connection: 'nope' });
    expect(missing.status).toBe(404);
  });

  it('answers 404 when the tool to test does not exist', async () => {
    expect((await call('POST', '/tools/tol_missing/test', { input: {} })).status).toBe(404);
  });
});
