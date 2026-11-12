import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import type { AppEnv } from '../env';
import { DEMO_SCOPE } from '../db/scope';
import { appendEntry } from '../ledger/writer';
import { seedInvestigation, seedPackCases } from '../test/cases';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';
import { seedBase, T0 } from '../test/fixtures';
import type { AuthUser } from '../types';

let db: ReturnType<typeof createTestDb>['db'];

const PROFILES = JSON.stringify([
  { name: 'hosted', label: 'H', kind: 'hosted', base_url: 'https://h/v1', model: 'big' },
  { name: 'onprem', label: 'O', kind: 'onprem', base_url: 'http://l/v1', model: 'small' },
]);

function get(path: string, devUser?: AuthUser) {
  const env = {
    AUTH_MODE: 'dev',
    CACHE: createFakeKv().kv,
    EVIDENCE: createFakeR2().bucket,
    AI_PROFILES: PROFILES,
  } as unknown as AppEnv;
  return createApp({ db, devUser }).request(`/api/v1${path}`, {}, env);
}

const json = async (res: Response) => JSON.parse(await res.text());

let caseId: string;

beforeEach(async () => {
  ({ db } = createTestDb());
  seedBase(db);
  [caseId] = (await seedPackCases(db, T0, [
    { n: 1, state: 'awaiting_review', createdAt: T0, dueAt: T0 + 48 * 3_600_000 },
  ])) as [string];
  await seedInvestigation(db, 'inv_a', caseId, {
    attempt: 1,
    profile: 'hosted',
    model: 'big',
    status: 'completed',
    startedAt: T0 + 1000,
    finishedAt: T0 + 4500,
    stepsCount: 7,
  });
  await seedInvestigation(db, 'inv_b', caseId, {
    attempt: 2,
    profile: 'onprem',
    model: 'small',
    status: 'running',
    startedAt: T0 + 9000,
    stepsCount: 2,
  });
  await seedInvestigation(db, 'inv_c', caseId, {
    attempt: 3,
    profile: 'deleted-profile',
    model: 'x',
    status: 'failed',
    startedAt: T0 + 5000,
    finishedAt: T0 + 5200,
  });
  await appendEntry(
    db,
    DEMO_SCOPE,
    {
      kind: 'analyst_action',
      caseId,
      payload: { action: 'escalate', actor: 'a@b.c', reason: 'odd' },
    },
    { now: () => T0 + 10 },
  );
  await appendEntry(
    db,
    DEMO_SCOPE,
    {
      kind: 'analyst_action',
      caseId,
      payload: { action: 'override', actor: 'd@e.f', to: 'manual_review', reason: 'valid charge' },
    },
    { now: () => T0 + 20 },
  );
});

describe('GET /audit/investigations', () => {
  it('lists investigations newest first with duration and provider kind', async () => {
    const res = await get('/audit/investigations');
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ total: 3, page: 1, pageSize: 25 });
    expect(body.items.map((i: { id: string }) => i.id)).toEqual(['inv_b', 'inv_c', 'inv_a']);
    expect(body.items[0]).toEqual({
      id: 'inv_b',
      case_id: caseId,
      model: 'small',
      profile: 'onprem',
      provider_kind: 'onprem',
      steps_count: 2,
      duration_ms: null,
      status: 'running',
      started_at: T0 + 9000,
    });
    expect(body.items[1]).toMatchObject({
      provider_kind: null,
      duration_ms: 200,
      status: 'failed',
    });
    expect(body.items[2]).toMatchObject({ provider_kind: 'hosted', duration_ms: 3500 });
  });

  it('paginates and validates bounds', async () => {
    const second = await json(await get('/audit/investigations?pageSize=2&page=2'));
    expect(second.items.map((i: { id: string }) => i.id)).toEqual(['inv_a']);
    expect(second.total).toBe(3);
    expect((await get('/audit/investigations?page=0')).status).toBe(400);
    expect((await get('/audit/investigations?pageSize=101')).status).toBe(400);
  });
});

describe('GET /audit/actions', () => {
  it('lists analyst actions newest first with the case id', async () => {
    const body = await json(await get('/audit/actions'));
    expect(body.total).toBe(2);
    expect(body.items.map((a: { action: string }) => a.action)).toEqual(['override', 'escalate']);
    expect(body.items[0]).toMatchObject({
      case_id: caseId,
      case_type: 'Payment not credited',
      actor_email: 'd@e.f',
      action: 'override',
      outcome: 'manual_review',
      reason: 'valid charge',
      created_at: T0 + 20,
    });
  });

  it('is empty on an empty database and available to every role that can view audit', async () => {
    ({ db } = createTestDb());
    expect(await json(await get('/audit/actions'))).toMatchObject({ items: [], total: 0 });
    for (const role of ['admin', 'analyst', 'viewer'] as const) {
      expect((await get('/audit/actions', { email: 'x@y.z', role })).status, role).toBe(200);
    }
  });
});
