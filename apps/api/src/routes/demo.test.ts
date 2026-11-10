import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { createEvalHarness } from '../test/evalHarness';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';
import { generateSeed, seedDatabase } from '../seed';
import type { AppEnv } from '../env';
import type { AuthUser } from '../types';

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

async function setup(devUser?: AuthUser) {
  const { db, sqlite } = createTestDb();
  const now = Date.UTC(2026, 9, 10, 12);
  await seedDatabase(db, { seed: 1, now });
  const data = generateSeed({ seed: 1, now });
  const enqueue = vi.fn<(id: string) => Promise<void>>(async () => undefined);
  const env = {
    AUTH_MODE: 'dev',
    CACHE: createFakeKv().kv,
    EVIDENCE: createFakeR2().bucket,
    AI_PROFILES: '[]',
  } as unknown as AppEnv;
  const app = createApp({ db, enqueue, devUser });
  const post = (body: unknown) =>
    app.request(
      '/api/v1/demo/submit',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      env,
    );
  const get = (path: string) => app.request(`/api/v1${path}`, {}, env);
  return { db, sqlite, data, enqueue, post, get };
}

const json = async (res: Response) => JSON.parse(await res.text());

describe('POST /demo/submit', () => {
  it('creates queued disputes from unused demo cases and enqueues each', async () => {
    const t = await setup();
    const res = await t.post({ count: 5 });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ created: 5, remaining: 35 });
    expect(body.dispute_ids).toHaveLength(5);
    expect(t.enqueue.mock.calls.map((c) => c[0])).toEqual(body.dispute_ids);

    const rows = t.sqlite
      .prepare(
        `select d.status, d.reason_code, d.customer_notes, d.amount_minor, t.amount_minor as txn_amount, c.consumed_dispute_id as consumed from disputes d join transactions t on t.id = d.transaction_id join demo_cases c on c.consumed_dispute_id = d.id`,
      )
      .all() as {
      status: string;
      amount_minor: number;
      txn_amount: number;
      customer_notes: string | null;
    }[];
    expect(rows).toHaveLength(5);
    expect(
      rows.every(
        (r) => r.status === 'queued' && r.amount_minor === r.txn_amount && r.customer_notes,
      ),
    ).toBe(true);
  });

  it('defaults to three cases and submits all with all:true', async () => {
    const t = await setup();
    expect((await json(await t.post({}))).created).toBe(3);
    const all = await json(await t.post({ all: true }));
    expect(all).toMatchObject({ created: 37, remaining: 0 });
    expect((await json(await t.post({ all: true }))).created).toBe(0);
  });

  it('filters by classification type', async () => {
    const t = await setup();
    const body = await json(await t.post({ all: true, types: ['unauthorised_payment'] }));
    expect(body.created).toBe(8);
    const types = t.sqlite
      .prepare(
        `select distinct c.expected_classified_type as t from demo_cases c where c.consumed_dispute_id is not null`,
      )
      .all() as { t: string }[];
    expect(types).toEqual([{ t: 'unauthorised_payment' }]);
  });

  it('never uses a demo case twice and never double-books a transaction', async () => {
    const t = await setup();
    const first = await json(await t.post({ count: 10 }));
    const second = await json(await t.post({ count: 10 }));
    expect(new Set([...first.dispute_ids, ...second.dispute_ids]).size).toBe(20);
    const txns = t.sqlite
      .prepare('select transaction_id, count(*) as n from disputes group by transaction_id')
      .all() as { n: number }[];
    expect(txns.every((r) => r.n === 1)).toBe(true);
  });

  it('marks a dispute failed when it cannot be enqueued', async () => {
    const t = await setup();
    t.enqueue.mockRejectedValueOnce(new Error('queue down'));
    const body = await json(await t.post({ count: 2 }));
    expect(body.created).toBe(2);
    const statuses = (
      t.sqlite.prepare('select status from disputes order by created_at, id').all() as {
        status: string;
      }[]
    ).map((r) => r.status);
    expect(statuses.sort()).toEqual(['failed', 'queued']);
  });

  it('validates the body', async () => {
    const t = await setup();
    expect((await t.post({ count: 0 })).status).toBe(400);
    expect((await t.post({ count: 41 })).status).toBe(400);
    expect((await t.post({ types: ['nonsense'] })).status).toBe(400);
  });

  it.each(['analyst', 'viewer'] as const)('is admin only (%s gets 403)', async (role) => {
    const t = await setup({ email: 'x@y.z', role });
    expect((await t.post({ count: 1 })).status).toBe(403);
    expect((await t.get('/demo/eval')).status).toBe(403);
    expect(t.enqueue).not.toHaveBeenCalled();
  });
});

describe('GET /demo/eval', () => {
  it('is empty before anything is submitted', async () => {
    const t = await setup();
    const body = await json(await t.get('/demo/eval'));
    expect(body.rows).toEqual([]);
    expect(body.summary).toMatchObject({ total_cases: 40, submitted: 0, evaluated: 0, pending: 0 });
    expect(body.accuracy).toBe(0);
  });

  it('shows submitted but unfinished cases as pending and leaves them out of the accuracy', async () => {
    const t = await setup();
    await t.post({ count: 4 });
    const body = await json(await t.get('/demo/eval'));
    expect(body.summary).toMatchObject({ submitted: 4, pending: 4, evaluated: 0 });
    expect(
      body.rows.every(
        (r: { pending: boolean; actual_type: unknown }) => r.pending && r.actual_type === null,
      ),
    ).toBe(true);
  });

  it('counts failed investigations as wrong rather than hiding them', async () => {
    const h = await createEvalHarness();
    const submit = await h.app.request(
      '/api/v1/demo/submit',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ count: 3 }),
      },
      h.env,
    );
    const ids = (await json(submit)).dispute_ids as string[];
    h.sqlite.prepare(`update disputes set status = 'failed' where id = ?`).run(ids[0]);
    h.sqlite
      .prepare(
        `update investigations set status = 'failed', policy_disposition = null where dispute_id = ?`,
      )
      .run(ids[0]);
    const body = await json(await h.app.request('/api/v1/demo/eval', {}, h.env));
    expect(body.summary).toMatchObject({ submitted: 3, evaluated: 3, pending: 0 });
    expect(body.rows.filter((r: { match: boolean }) => !r.match)).toHaveLength(1);
    expect(body.accuracy).toBeCloseTo(2 / 3);
  });
});
