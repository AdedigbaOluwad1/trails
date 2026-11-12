import { DEMO_SCOPE } from '../db/scope';
import { beforeEach, describe, expect, it } from 'vitest';
import { appendStep } from '../ledger/writer';
import { createApp } from '../app';
import type { AppEnv } from '../env';
import { analystActions } from '../db/schema';
import { createFakeR2, createTestDb } from '../test/db';
import {
  addDispute,
  addInvestigation,
  addStep,
  addTransaction,
  seedBase,
  T0,
} from '../test/fixtures';

const AI_PROFILES = JSON.stringify([
  {
    name: 'onprem',
    label: 'On-premise',
    kind: 'onprem',
    base_url: 'http://localhost:11434/v1',
    model: 'm',
  },
]);

let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];
let r2: ReturnType<typeof createFakeR2>;

function get(path: string, env: Partial<AppEnv> = {}) {
  const fullEnv = { AUTH_MODE: 'dev', AI_PROFILES, EVIDENCE: r2.bucket, ...env } as AppEnv;
  return createApp({ db }).request(`/api/v1${path}`, {}, fullEnv);
}

async function json(res: Response) {
  return JSON.parse(await res.text());
}

function ids(body: { items: { id: string }[] }) {
  return body.items.map((i) => i.id);
}

beforeEach(() => {
  ({ db, sqlite } = createTestDb());
  r2 = createFakeR2();
  seedBase(db);
  addTransaction(db, 'txn_1');
  addTransaction(db, 'txn_2');
  addTransaction(db, 'txn_3');
  addDispute(db, 'dsp_1', 'txn_1', {
    createdAt: T0 + 1,
    updatedAt: T0 + 1,
    amountMinor: 250_000,
    slaDueAt: T0 + 300,
  });
  addDispute(db, 'dsp_2', 'txn_2', {
    createdAt: T0 + 2,
    updatedAt: T0 + 2,
    amountMinor: 900_000,
    slaDueAt: T0 + 100,
    status: 'awaiting_review',
    classifiedType: 'unauthorised_payment',
    reasonCode: 'unauthorised',
  });
  addDispute(db, 'dsp_3', 'txn_3', {
    createdAt: T0 + 3,
    updatedAt: T0 + 3,
    amountMinor: 100_000,
    slaDueAt: T0 + 200,
    status: 'resolved',
    resolvedBy: 'agent',
    classifiedType: 'duplicate_charge',
  });
  addInvestigation(db, 'inv_2', 'dsp_2', {
    status: 'completed',
    confidence: 0.7,
    fraudSuspected: true,
    outcome: 'escalate',
    policyDisposition: 'needs_review',
    policyReasonsJson: '["fraud_suspected","review_type"]',
    evidenceJson: '[{"tool_call_id":"stp_inv_2_1","claim":"New device"}]',
    finishedAt: T0 + 50,
  });
  addInvestigation(db, 'inv_3', 'dsp_3', {
    status: 'completed',
    confidence: 0.95,
    policyDisposition: 'auto_resolve',
    finishedAt: T0 + 60,
  });
});

describe('GET /disputes', () => {
  it('returns the paged shape with the default sort (newest first)', async () => {
    const res = await get('/disputes');
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(ids(body)).toEqual(['dsp_3', 'dsp_2', 'dsp_1']);
    expect(body).toMatchObject({ total: 3, page: 1, pageSize: 25 });
    expect(body.items[1]).toMatchObject({
      reference: 'ref_txn_2',
      customer_name: 'Ada Obi',
      status: 'awaiting_review',
      classified_type: 'unauthorised_payment',
      confidence: 0.7,
      fraud_suspected: true,
      policy_disposition: 'needs_review',
    });
    expect(body.items[2]).toMatchObject({ confidence: null, fraud_suspected: false });
  });

  it('filters by one or several statuses and types', async () => {
    expect(ids(await json(await get('/disputes?status=queued')))).toEqual(['dsp_1']);
    expect(ids(await json(await get('/disputes?status=queued&status=resolved&order=asc')))).toEqual(
      ['dsp_1', 'dsp_3'],
    );
    expect(ids(await json(await get('/disputes?type=duplicate_charge')))).toEqual(['dsp_3']);
    expect((await get('/disputes?status=nonsense')).status).toBe(400);
  });

  it('searches by dispute id, reference and customer name', async () => {
    expect(ids(await json(await get('/disputes?q=dsp_2')))).toEqual(['dsp_2']);
    expect(ids(await json(await get('/disputes?q=ref_txn_1')))).toEqual(['dsp_1']);
    expect((await json(await get('/disputes?q=obi'))).total).toBe(3);
  });

  it.each([
    ['created_at', 'asc', ['dsp_1', 'dsp_2', 'dsp_3']],
    ['created_at', 'desc', ['dsp_3', 'dsp_2', 'dsp_1']],
    ['sla_due_at', 'asc', ['dsp_2', 'dsp_3', 'dsp_1']],
    ['sla_due_at', 'desc', ['dsp_1', 'dsp_3', 'dsp_2']],
    ['amount_minor', 'asc', ['dsp_3', 'dsp_1', 'dsp_2']],
    ['amount_minor', 'desc', ['dsp_2', 'dsp_1', 'dsp_3']],
    ['confidence', 'desc', ['dsp_3', 'dsp_2', 'dsp_1']],
    ['confidence', 'asc', ['dsp_2', 'dsp_3', 'dsp_1']],
    ['updated_at', 'asc', ['dsp_1', 'dsp_2', 'dsp_3']],
    ['updated_at', 'desc', ['dsp_3', 'dsp_2', 'dsp_1']],
    ['priority', 'asc', ['dsp_2', 'dsp_1', 'dsp_3']],
    ['priority', 'desc', ['dsp_3', 'dsp_1', 'dsp_2']],
  ])('sorts by %s %s', async (sort, order, expected) => {
    expect(ids(await json(await get(`/disputes?sort=${sort}&order=${order}`)))).toEqual(expected);
  });

  it('orders priority by status (awaiting review first, resolved last) then by SLA', async () => {
    addTransaction(db, 'txn_4');
    addDispute(db, 'dsp_4', 'txn_4', {
      status: 'awaiting_review',
      createdAt: T0 + 4,
      updatedAt: T0 + 4,
      slaDueAt: T0 + 50,
    });
    expect(ids(await json(await get('/disputes?sort=priority&order=asc')))).toEqual([
      'dsp_4',
      'dsp_2',
      'dsp_1',
      'dsp_3',
    ]);
  });

  it('rejects unknown sort fields', async () => {
    expect((await get('/disputes?sort=colour')).status).toBe(400);
  });

  it('enforces pagination bounds', async () => {
    expect((await get('/disputes?page=0')).status).toBe(400);
    expect((await get('/disputes?pageSize=0')).status).toBe(400);
    expect((await get('/disputes?pageSize=101')).status).toBe(400);
    expect((await get('/disputes?page=abc')).status).toBe(400);
    expect((await get('/disputes?pageSize=100')).status).toBe(200);

    const second = await json(await get('/disputes?pageSize=2&page=2&order=asc'));
    expect(ids(second)).toEqual(['dsp_3']);
    expect(second).toMatchObject({ total: 3, page: 2, pageSize: 2 });

    const beyond = await json(await get('/disputes?pageSize=2&page=9'));
    expect(beyond.items).toEqual([]);
    expect(beyond.total).toBe(3);
  });

  it('requires authentication', async () => {
    expect((await get('/disputes', { AUTH_MODE: 'access' })).status).toBe(401);
  });

  it('hides case content from staff who may only see status', async () => {
    const env = { AUTH_MODE: 'dev', AI_PROFILES, EVIDENCE: r2.bucket } as AppEnv;
    const app = createApp({ db, devUser: { email: 'v@bank.example', role: 'viewer' } });
    expect((await app.request('/api/v1/disputes', {}, env)).status).toBe(403);
    expect((await app.request('/api/v1/disputes/dsp_1', {}, env)).status).toBe(403);
  });

  it('has no write routes left', async () => {
    const env = { AUTH_MODE: 'dev', AI_PROFILES, EVIDENCE: r2.bucket } as AppEnv;
    const init = {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    };
    const app = createApp({ db });
    for (const path of ['/disputes', '/disputes/dsp_1/approve', '/disputes/dsp_1/retry']) {
      expect((await app.request(`/api/v1${path}`, init, env)).status).toBe(404);
    }
  });
});

describe('GET /disputes/{id}', () => {
  it('returns the dispute with transaction, customer, investigation and actions', async () => {
    await db.insert(analystActions).values({
      id: 'act_1',
      disputeId: 'dsp_2',
      actorEmail: 'a@b.c',
      action: 'escalate',
      reason: 'looks odd',
      createdAt: T0 + 70,
    });
    const res = await get('/disputes/dsp_2');
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.dispute).toMatchObject({
      id: 'dsp_2',
      customer_notes: null,
      resolution_action: null,
      resolved_at: null,
    });
    expect(body.transaction).toMatchObject({
      id: 'txn_2',
      merchant_name: 'Shoprite',
      amount_minor: 250_000,
    });
    expect(body.customer).toMatchObject({ id: 'cus_1', name: 'Ada Obi', home_city: 'Lagos' });
    expect(body.investigation).toMatchObject({
      id: 'inv_2',
      provider_kind: 'onprem',
      classified_type: 'unauthorised_payment',
      evidence: [{ tool_call_id: 'stp_inv_2_1', claim: 'New device' }],
      policy_reasons: ['fraud_suspected', 'review_type'],
    });
    expect(body.analyst_actions).toEqual([
      expect.objectContaining({ id: 'act_1', action: 'escalate', reason: 'looks odd' }),
    ]);
  });

  it('returns a null investigation for a dispute that has not started', async () => {
    const body = await json(await get('/disputes/dsp_1'));
    expect(body.investigation).toBeNull();
    expect(body.analyst_actions).toEqual([]);
  });

  it('returns null provider_kind and empty lists for unreadable stored JSON', async () => {
    addInvestigation(db, 'inv_bad', 'dsp_1', {
      profile: 'unknown',
      evidenceJson: 'not json',
      policyReasonsJson: '["made_up"]',
    });
    const body = await json(await get('/disputes/dsp_1'));
    expect(body.investigation).toMatchObject({
      provider_kind: null,
      evidence: [],
      policy_reasons: [],
    });
  });

  it('returns 404 in the standard shape for a missing dispute', async () => {
    const res = await get('/disputes/dsp_missing');
    expect(res.status).toBe(404);
    expect(await json(res)).toMatchObject({ error: { code: 'not_found' } });
  });
});

describe('GET /disputes/{id}/trace', () => {
  beforeEach(() => {
    addInvestigation(db, 'inv_run', 'dsp_1', { status: 'running' });
    addStep(db, 'inv_run', 1, {
      kind: 'system',
      toolName: null,
      outputJson: '{"message":"Started"}',
    });
    addStep(db, 'inv_run', 2);
    addStep(db, 'inv_run', 3, {
      outputJson: '{"ok":false,"error":"Settlement not found"}',
      toolName: 'get_settlement_status',
    });
  });

  it('summarises model turns by the tools they asked for or what they said', async () => {
    addStep(db, 'inv_run', 4, {
      kind: 'model',
      toolName: null,
      outputJson:
        '{"content":null,"tool_calls":[{"id":"c","name":"get_ledger_entries"},{"id":"d","name":"get_merchant_info"}]}',
    });
    addStep(db, 'inv_run', 5, {
      kind: 'model',
      toolName: null,
      outputJson: '{"content":"I will decide now.","tool_calls":[]}',
    });
    const body = await json(await get('/disputes/dsp_1/trace?after_seq=3'));
    expect(body.steps[0]).toMatchObject({
      title: 'Model turn',
      summary: 'Requested: get ledger entries, get merchant info',
    });
    expect(body.steps[1].summary).toBe('I will decide now.');
  });

  it('returns all steps in order with derived title, summary and ok', async () => {
    const body = await json(await get('/disputes/dsp_1/trace'));
    expect(body.done).toBe(false);
    expect(body.investigation).toMatchObject({ id: 'inv_run', status: 'running' });
    expect(body.steps.map((s: { seq: number }) => s.seq)).toEqual([1, 2, 3]);
    expect(body.steps[0]).toMatchObject({
      kind: 'system',
      title: 'System event',
      summary: 'Started',
    });
    expect(body.steps[1]).toMatchObject({
      title: 'Get ledger entries',
      summary: '1 item',
      ok: true,
      input: { transaction_id: 'txn_1' },
      latency_ms: 12,
    });
    expect(body.steps[2]).toMatchObject({ ok: false, summary: 'Settlement not found' });
  });

  it('reads incrementally with after_seq', async () => {
    const body = await json(await get('/disputes/dsp_1/trace?after_seq=2'));
    expect(body.steps.map((s: { seq: number }) => s.seq)).toEqual([3]);
    const empty = await json(await get('/disputes/dsp_1/trace?after_seq=3'));
    expect(empty.steps).toEqual([]);
    expect((await get('/disputes/dsp_1/trace?after_seq=-1')).status).toBe(400);
  });

  it('reports done once the investigation is terminal', async () => {
    const body = await json(await get('/disputes/dsp_3/trace'));
    expect(body.done).toBe(true);
    expect(body.investigation.id).toBe('inv_3');
  });

  it('uses the latest attempt', async () => {
    addInvestigation(db, 'inv_new', 'dsp_1', { attempt: 2, status: 'running' });
    addStep(db, 'inv_new', 1, { kind: 'system', toolName: null, outputJson: '{}' });
    const body = await json(await get('/disputes/dsp_1/trace'));
    expect(body.investigation.id).toBe('inv_new');
    expect(body.steps).toHaveLength(1);
  });

  it('returns an empty, not-done trace before an investigation exists and 404 for unknown ids', async () => {
    expect(await json(await get('/disputes/dsp_2/trace'))).toMatchObject({ done: true });
    addDispute(db, 'dsp_new', 'txn_1', { id: 'dsp_new' });
    expect(await json(await get('/disputes/dsp_new/trace'))).toEqual({
      investigation: null,
      steps: [],
      done: false,
    });
    expect((await get('/disputes/dsp_missing/trace')).status).toBe(404);
  });
});

describe('GET /disputes/{id}/case-file', () => {
  it('generates the file when no snapshot is stored', async () => {
    await appendStep(db, DEMO_SCOPE, {
      investigationId: 'inv_2',
      kind: 'tool',
      toolName: 'get_transaction',
      input: { transaction_id: 'txn_2' },
      output: { ok: true, data: {} },
    });
    const res = await get('/disputes/dsp_2/case-file');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="case-dsp_2.json"');
    const body = await json(res);
    expect(body).toMatchObject({
      dispute: { id: 'dsp_2' },
      transaction: { id: 'txn_2' },
      investigation: { id: 'inv_2' },
      chain_verification: { valid: true, checked: 1 },
      generated_at: expect.any(Number),
    });
    expect(body.steps).toHaveLength(1);
  });

  it('serves the stored snapshot when one exists', async () => {
    r2 = createFakeR2({ 'ws_demo/cases/dsp_2/case-file.json': { marker: 'from-r2' } });
    const body = await json(await get('/disputes/dsp_2/case-file'));
    expect(body).toEqual({ marker: 'from-r2' });
  });

  it('returns 404 when the dispute does not exist', async () => {
    expect((await get('/disputes/dsp_missing/case-file')).status).toBe(404);
  });
});

describe('GET /disputes/{id}/verify', () => {
  it('verifies the latest investigation chain', async () => {
    addInvestigation(db, 'inv_chain', 'dsp_1', { status: 'running' });
    await appendStep(db, DEMO_SCOPE, {
      investigationId: 'inv_chain',
      kind: 'system',
      input: { event: 'start' },
      output: { message: 'Started' },
    });
    await appendStep(db, DEMO_SCOPE, {
      investigationId: 'inv_chain',
      kind: 'tool',
      toolName: 'get_transaction',
      input: { transaction_id: 'txn_1' },
      output: { ok: true, data: {} },
    });
    expect(await json(await get('/disputes/dsp_1/verify'))).toEqual({ valid: true, checked: 2 });
    const caseFile = await json(await get('/disputes/dsp_1/case-file'));
    expect(caseFile.chain_verification).toEqual({ valid: true, checked: 2 });
  });

  it('reports the broken seq after tampering', async () => {
    addInvestigation(db, 'inv_chain', 'dsp_1', { status: 'running' });
    for (const n of [1, 2, 3]) {
      await appendStep(db, DEMO_SCOPE, {
        investigationId: 'inv_chain',
        kind: 'system',
        input: { n },
        output: { n },
      });
    }
    sqlite
      .prepare(
        `update ledger_entries set output_json = '{"n":42}' where ws_seq = (select min(ws_seq) + 1 from ledger_entries where investigation_id = 'inv_chain')`,
      )
      .run();
    expect(await json(await get('/disputes/dsp_1/verify'))).toEqual({
      valid: false,
      checked: 2,
      broken_at_seq: 2,
    });
  });

  it('is valid with zero checked steps before an investigation, and 404 for unknown ids', async () => {
    expect(await json(await get('/disputes/dsp_1/verify'))).toEqual({ valid: true, checked: 0 });
    expect((await get('/disputes/dsp_missing/verify')).status).toBe(404);
    const caseFile = await json(await get('/disputes/dsp_1/case-file'));
    expect(caseFile.chain_verification).toBeNull();
  });
});
