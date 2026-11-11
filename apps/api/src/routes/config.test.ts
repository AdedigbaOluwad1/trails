import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import type { AppEnv } from '../env';
import type { AuthUser } from '../types';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';
import { addDispute, addTransaction, seedBase, T0 } from '../test/fixtures';
import { seedInvestigation, seedPackCases } from '../test/cases';

const PROFILES = JSON.stringify([
  {
    name: 'hosted',
    label: 'Hosted',
    kind: 'hosted',
    base_url: 'https://secret.example/v1',
    model: 'big',
  },
  {
    name: 'onprem',
    label: 'On-premise',
    kind: 'onprem',
    base_url: 'http://localhost:11434/v1',
    model: 'qwen',
  },
]);

let db: ReturnType<typeof createTestDb>['db'];
let fakeKv: ReturnType<typeof createFakeKv>;

function call(path: string, init: RequestInit = {}, devUser?: AuthUser) {
  const env = {
    AUTH_MODE: 'dev',
    AI_PROFILES: PROFILES,
    AI_ACTIVE_PROFILE: 'onprem',
    AI_KEY_HOSTED: 'sk-should-never-leak',
    CACHE: fakeKv.kv,
    EVIDENCE: createFakeR2().bucket,
  } as unknown as AppEnv;
  return createApp({ db, devUser, enqueue: async () => undefined }).request(
    `/api/v1${path}`,
    init,
    env,
  );
}

function put(body: unknown, devUser?: AuthUser) {
  return call(
    '/config',
    { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    devUser,
  );
}

async function json(res: Response) {
  return JSON.parse(await res.text());
}

beforeEach(() => {
  ({ db } = createTestDb());
  fakeKv = createFakeKv();
});

describe('config endpoints', () => {
  it('returns defaults, falling back to the env active profile', async () => {
    const res = await call('/config');
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({
      'policy.confidence_threshold': 0.9,
      'policy.value_cap_minor': 5_000_000,
      'agent.max_steps': 8,
      'ai.active_profile': 'onprem',
    });
  });

  it('lets an admin update values and persists them', async () => {
    const res = await put({ 'policy.confidence_threshold': 0.8, 'agent.max_steps': 5 });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({
      'policy.confidence_threshold': 0.8,
      'agent.max_steps': 5,
    });
    expect(await json(await call('/config'))).toMatchObject({ 'agent.max_steps': 5 });
  });

  it.each(['analyst', 'viewer'] as const)('returns 403 for a %s', async (role) => {
    const res = await put({ 'agent.max_steps': 5 }, { email: 'x@y.z', role });
    expect(res.status).toBe(403);
    expect(await json(res)).toMatchObject({ error: { code: 'forbidden' } });
    expect(await json(await call('/config'))).toMatchObject({ 'agent.max_steps': 8 });
  });

  it('lets non-admins read configuration', async () => {
    expect((await call('/config', {}, { email: 'x@y.z', role: 'viewer' })).status).toBe(200);
  });

  it('validates each key and rejects unknown keys', async () => {
    const bad = await put({ 'policy.confidence_threshold': 1.5 });
    expect(bad.status).toBe(400);
    expect(await json(bad)).toMatchObject({
      error: {
        code: 'validation_error',
        details: [expect.objectContaining({ path: 'policy.confidence_threshold' })],
      },
    });
    expect((await put({ 'nope.key': 1 })).status).toBe(400);
    expect((await put({ 'agent.max_steps': 99 })).status).toBe(400);
    expect((await put({ 'policy.auto_types': ['nonsense'] })).status).toBe(400);
  });

  it('only accepts known AI profiles as active', async () => {
    const bad = await put({ 'ai.active_profile': 'ghost' });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(await json(bad))).toContain('Unknown AI profile');
    const ok = await put({ 'ai.active_profile': 'hosted' });
    expect(ok.status).toBe(200);
    expect(await json(ok)).toMatchObject({ 'ai.active_profile': 'hosted' });
  });

  it('lists AI profiles without keys or URLs, marking the active one', async () => {
    const res = await call('/config/ai-profiles');
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain('sk-should-never-leak');
    expect(text).not.toContain('secret.example');
    expect(text).not.toContain('base_url');
    expect(JSON.parse(text)).toEqual([
      {
        name: 'hosted',
        label: 'Hosted',
        kind: 'hosted',
        model: 'big',
        endpoint: '••••••.example',
        active: false,
      },
      {
        name: 'onprem',
        label: 'On-premise',
        kind: 'onprem',
        model: 'qwen',
        endpoint: expect.any(String),
        active: true,
      },
    ]);
    await put({ 'ai.active_profile': 'hosted' });
    const after = await json(await call('/config/ai-profiles'));
    expect(after.find((p: { name: string }) => p.name === 'hosted').active).toBe(true);
  });
});

describe('POST /disputes and GET /metrics', () => {
  beforeEach(() => {
    seedBase(db);
    addTransaction(db, 'txn_1', { amountMinor: 777_000 });
  });

  function create(body: unknown, devUser?: AuthUser) {
    return call(
      '/disputes',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      devUser,
    );
  }

  it('creates a queued dispute with the transaction amount and a 72 hour SLA', async () => {
    const before = Date.now();
    const res = await create({
      transaction_id: 'txn_1',
      reason_code: 'duplicate',
      customer_notes: '  Charged twice  ',
    });
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body).toMatchObject({
      id: expect.stringMatching(/^dsp_/),
      transaction_id: 'txn_1',
      customer_id: 'cus_1',
      reference: 'ref_txn_1',
      reason_code: 'duplicate',
      amount_minor: 777_000,
      status: 'queued',
      customer_notes: 'Charged twice',
      resolution_action: null,
    });
    expect(body.sla_due_at - body.created_at).toBe(72 * 3_600_000);
    expect(body.created_at).toBeGreaterThanOrEqual(before);
    expect((await json(await call(`/disputes/${body.id}`))).dispute.status).toBe('queued');
  });

  it('returns 404 for a missing transaction', async () => {
    const res = await create({ transaction_id: 'txn_nope', reason_code: 'other' });
    expect(res.status).toBe(404);
    expect(await json(res)).toMatchObject({ error: { code: 'not_found' } });
  });

  it('returns 409 while an open dispute exists and allows a new one after it closes', async () => {
    addDispute(db, 'dsp_open', 'txn_1', { status: 'awaiting_review' });
    const conflict = await create({ transaction_id: 'txn_1', reason_code: 'duplicate' });
    expect(conflict.status).toBe(409);
    expect(await json(conflict)).toMatchObject({
      error: { code: 'dispute_exists', details: { dispute_id: 'dsp_open' } },
    });

    addTransaction(db, 'txn_2');
    addDispute(db, 'dsp_done', 'txn_2', { status: 'resolved' });
    expect((await create({ transaction_id: 'txn_2', reason_code: 'duplicate' })).status).toBe(201);
  });

  it('validates the body', async () => {
    expect((await create({ transaction_id: 'txn_1', reason_code: 'nonsense' })).status).toBe(400);
    expect((await create({ reason_code: 'other' })).status).toBe(400);
    expect(
      (
        await create({
          transaction_id: 'txn_1',
          reason_code: 'other',
          customer_notes: 'x'.repeat(2001),
        })
      ).status,
    ).toBe(400);
  });

  it('forbids viewers from opening disputes but not analysts', async () => {
    const body = { transaction_id: 'txn_1', reason_code: 'other' };
    expect((await create(body, { email: 'v@y.z', role: 'viewer' })).status).toBe(403);
    expect((await create(body, { email: 'a@y.z', role: 'analyst' })).status).toBe(201);
  });

  it('serves metrics', async () => {
    const [caseId] = await seedPackCases(db, T0, [
      { n: 1, state: 'queued', createdAt: T0, dueAt: T0 + 1_000 },
    ]);
    await seedInvestigation(db, 'inv_1', caseId!);
    const res = await call('/metrics');
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.counts_by_status.queued).toBe(1);
    expect(body.throughput_by_hour).toHaveLength(24);
  });
});

describe('POST /config/ai-profiles/{name}/test', () => {
  function testProfile(name: string, fetchImpl: typeof fetch, devUser?: AuthUser) {
    const env = {
      AUTH_MODE: 'dev',
      AI_PROFILES: PROFILES,
      AI_ACTIVE_PROFILE: 'onprem',
      AI_KEY_HOSTED: 'sk-should-never-leak',
      CACHE: fakeKv.kv,
      EVIDENCE: createFakeR2().bucket,
    } as unknown as AppEnv;
    return createApp({ db, devUser, fetch: fetchImpl }).request(
      `/api/v1/config/ai-profiles/${name}/test`,
      { method: 'POST' },
      env,
    );
  }

  const okFetch = (async () =>
    new Response(JSON.stringify({ model: 'served', choices: [{ message: { content: 'ok' } }] }), {
      status: 200,
    })) as unknown as typeof fetch;

  it('reports success with latency and the served model', async () => {
    const res = await testProfile('onprem', okFetch);
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true, latency_ms: expect.any(Number), model: 'served' });
  });

  it('reports a provider failure as ok:false without leaking keys', async () => {
    const failing = (async () =>
      new Response(JSON.stringify({ error: { message: 'bad key sk-should-never-leak' } }), {
        status: 401,
      })) as unknown as typeof fetch;
    const res = await testProfile('hosted', failing);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ ok: false, model: 'big' });
    expect(body.error).toContain('401');
    expect(JSON.stringify(body)).not.toContain('sk-should-never-leak');
  });

  it('returns 404 for unknown profiles and 403 for non-admins', async () => {
    expect((await testProfile('ghost', okFetch)).status).toBe(404);
    expect((await testProfile('onprem', okFetch, { email: 'a@b.c', role: 'analyst' })).status).toBe(
      403,
    );
  });
});
