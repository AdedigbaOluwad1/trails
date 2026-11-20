import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { ConfigService } from '../config/service';
import { DEMO_SCOPE } from '../db/scope';
import { fixtureFetch } from '../test/demoFetch';
import type { AppEnv } from '../env';
import { generateSeed, seedDatabase } from '../seed';
import { createCase } from '../services/cases';
import { importPack } from '../services/packs';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';
import {
  createScriptedProvider,
  stepIdsFrom,
  toolTurn,
  type ScriptEntry,
} from '../test/fakeProvider';
import { handleQueue, type ConsumerDeps } from '../queue/consumer';
import { INVESTIGATION_QUEUE } from '../queue/names';
import { cases, staff, webhookDeliveries, webhookEndpoints } from '../db/schema';
import { emitEvent, NEUTRAL_EVENT_DATA } from '../services/webhookEvents';
import { eq } from 'drizzle-orm';
import { SAFE_CUSTOMER_MESSAGE } from '../agent/customerMessage';

const NOW = Date.UTC(2026, 9, 10, 12);
let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];
let config: ConfigService;
let intake: Record<string, unknown>;
const env = () =>
  ({
    EVIDENCE: createFakeR2().bucket,
    AI_PROFILES: '[]',
    CACHE: createFakeKv().kv,
  }) as unknown as AppEnv;

beforeEach(async () => {
  ({ db, sqlite } = createTestDb());
  await seedDatabase(db, { seed: 1, now: NOW });
  config = new ConfigService({
    db,
    scope: DEMO_SCOPE,
    kv: createFakeKv().kv,
    aiActiveProfileFallback: 'onprem',
    now: () => NOW,
  });
  const data = generateSeed({ seed: 1, now: NOW });
  const demo = data.demoCases.find((c) => c.expectedClassifiedType === 'failed_transfer_debit')!;
  const txn = data.transactions.find((t) => t.id === demo.transactionId)!;
  intake = {
    transaction_id: txn.id,
    customer_id: txn.customerId,
    amount_minor: txn.amountMinor,
    reason_code: 'failed_transfer',
  };
  await importPack(
    { db, scope: DEMO_SCOPE, actor: 'ada@bank.example', now: () => NOW },
    'payment-not-credited',
    {},
  );
  await db.insert(staff).values(
    (
      [
        ['ada', '810001', 'admin'],
        ['tunde', '810002', 'analyst'],
        ['sade', '810003', 'viewer'],
      ] as const
    ).map(([id, staffId, role]) => ({
      id,
      workspaceId: 'ws_demo',
      staffId,
      name: id,
      email: `${id}@bank.example`,
      role,
      status: 'active' as const,
      createdAt: NOW,
      lastSignInAt: NOW,
    })),
  );
  sqlite
    .prepare(`update workspaces set shadow_mode = 0, auto_execute_enabled = 1 where id = 'ws_demo'`)
    .run();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

function script(confidence: number): ScriptEntry[] {
  return [
    toolTurn([
      { id: 'a', name: 'get_ledger_entries', arguments: {} },
      { id: 'b', name: 'get_settlement_status', arguments: {} },
    ]),
    (request) => {
      const ids = stepIdsFrom(request);
      return toolTurn([
        {
          name: 'submit_decision',
          arguments: {
            outcome: 'reverse_debit',
            confidence,
            risk_level: 'low',
            reasoning:
              'The debit has no matching credit and the settlement failed for the transfer.',
            evidence: [
              {
                tool_call_id: ids[0],
                claim: 'A debit exists.',
                path: 'summary.has_debit',
                quote: 'true',
              },
              { tool_call_id: ids[1], claim: 'Settlement did not complete.', path: 'status' },
            ],
            customer_message: 'Your transfer failed and we are returning the money to you now.',
          },
        },
      ]);
    },
  ];
}

function deps(entries: ScriptEntry[]): ConsumerDeps {
  const { provider } = createScriptedProvider(entries);
  return {
    db,
    config,
    now: () => NOW,
    fetch: fixtureFetch(db, DEMO_SCOPE, () => NOW),
    getProvider: async (name) => ({ profile: { name, model: 'scripted' }, provider }),
  };
}

const message = (body: unknown, attempts = 1) => ({
  id: 'm',
  timestamp: new Date(),
  body,
  attempts,
  ack: vi.fn(),
  retry: vi.fn(),
});

const batch = (queue: string, m: ReturnType<typeof message>) =>
  ({
    queue,
    messages: [m],
    ackAll: vi.fn(),
    retryAll: vi.fn(),
  }) as unknown as MessageBatch<unknown>;

function call(path: string, as: string) {
  const app = createApp({ db, fetch: fixtureFetch(db, DEMO_SCOPE, () => NOW) });
  return app.request(`/api/v1${path}`, { headers: { 'x-dev-user': as } }, {
    ...env(),
    AUTH_MODE: 'dev',
  } as AppEnv);
}

const json = async (res: Response) => JSON.parse(await res.text());

async function investigate(id: string, confidence: number) {
  await handleQueue(
    batch(INVESTIGATION_QUEUE, message({ workspaceId: DEMO_SCOPE.workspaceId, caseId: id })),
    env(),
    deps(script(confidence)),
  );
}

async function create(key: string, extra: Record<string, unknown> = {}) {
  return createCase(
    { db, scope: DEMO_SCOPE, now: () => NOW },
    { caseType: 'payment-not-credited', intake, idempotencyKey: key, ...extra },
  );
}

describe('GET /cases', () => {
  it('lists cases with their outcome, newest first, and filters by state', async () => {
    const done = await create('case-key-0001');
    const open = await create('case-key-0002', { externalRef: 'REF-OPEN' });
    await investigate(done.id, 0.96);

    const all = await json(await call('/cases', '810002'));
    expect(all.total).toBe(2);
    const resolved = all.items.find((item: { id: string }) => item.id === done.id);
    expect(resolved).toMatchObject({
      case_type: 'payment-not-credited',
      state: 'awaiting_review',
      outcome: 'reverse_debit',
      disposition: 'auto_resolve',
      pending_action: true,
    });
    expect(resolved.confidence).toBeCloseTo(0.96);

    const queued = await json(await call('/cases?state=queued', '810002'));
    expect(queued.items.map((item: { id: string }) => item.id)).toEqual([open.id]);

    const several = await json(await call('/cases?state=awaiting_review,queued', '810002'));
    expect(several.items.map((item: { id: string }) => item.id).sort()).toEqual(
      [done.id, open.id].sort(),
    );
    expect((await call('/cases?state=awaiting_review,bogus', '810002')).status).toBe(400);

    const found = await json(await call('/cases?q=REF-OPEN', '810002'));
    expect(found.total).toBe(1);
    const none = await json(await call('/cases?q=%25', '810002'));
    expect(none.total).toBe(0);
  });

  it('pages the results', async () => {
    for (const n of [1, 2, 3]) await create(`case-key-000${n}`);
    const page = await json(await call('/cases?page=2&page_size=2', '810002'));
    expect(page).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(page.items).toHaveLength(1);
  });

  it('is open to support and does not cross workspaces', async () => {
    await create('case-key-0001');
    expect((await call('/cases', '810003')).status).toBe(200);
    sqlite
      .prepare(
        `insert into workspaces (id, name, slug, created_at, updated_at) values ('ws_other', 'Other', 'other', 1, 1)`,
      )
      .run();
    await db.insert(staff).values({
      id: 'oth',
      workspaceId: 'ws_other',
      staffId: '820001',
      name: 'oth',
      email: 'oth@bank.example',
      role: 'admin',
      status: 'active',
      createdAt: NOW,
      lastSignInAt: NOW,
    });
    expect((await json(await call('/cases', '820001'))).total).toBe(0);
  });
});

describe('GET /cases/{id}', () => {
  it('gives analysts the full view with checked evidence', async () => {
    const made = await create('case-key-0001');
    await investigate(made.id, 0.96);
    const body = await json(await call(`/cases/${made.id}`, '810002'));
    expect(body).toMatchObject({
      view: 'full',
      id: made.id,
      state: 'awaiting_review',
      resolved_by: null,
      amount_minor: intake.amount_minor,
    });
    expect(body.actions).toHaveLength(1);
    expect(body.actions[0]).toMatchObject({
      action_key: 'post_reversal',
      kind: 'external',
      state: 'awaiting_approval',
      requires_approval: true,
    });
    expect(body.investigation).toMatchObject({
      status: 'completed',
      disposition: 'auto_resolve',
      evidence_valid: true,
      decision: { outcome: 'reverse_debit', flags: [] },
    });
    expect(body.investigation.evidence).toHaveLength(2);
    expect(body.investigation.evidence[0]).toMatchObject({ verified: true, value: 'true' });
    const trace = await json(await call(`/cases/${made.id}/trace`, '810002'));
    const refs = trace.steps
      .map((step: { step_ref: string | null }) => step.step_ref)
      .filter((ref: string | null) => ref !== null);
    const cited = body.investigation.evidence.map((item: { step_id: string }) => item.step_id);
    expect(cited).toEqual(['S1', 'S2']);
    expect(refs).toEqual(expect.arrayContaining(cited));
    expect(
      body.investigation.decision.evidence.map((item: { step_id: string }) => item.step_id),
    ).toEqual(cited);
    expect(body.message_to_requester).toBe(SAFE_CUSTOMER_MESSAGE);
    expect(body.ledger_entry_count).toBeGreaterThan(0);
  });

  it('gives support the reduced view without the intake or the reasoning', async () => {
    const made = await create('case-key-0001');
    await investigate(made.id, 0.96);
    const body = await json(await call(`/cases/${made.id}`, '810003'));
    expect(body.view).toBe('support');
    expect(body).toMatchObject({
      state: 'awaiting_review',
      status_text: "We've checked the records and a specialist is reviewing the result.",
      owner: 'Disputes team',
      notes: [],
    });
    expect(body.reply_draft).toContain(body.external_ref);
    expect(JSON.stringify(body)).not.toContain('returning the money');
    expect(JSON.stringify(body)).not.toContain('reverse_debit');
    expect(body).not.toHaveProperty('outcome');
    expect(body).not.toHaveProperty('message_to_requester');
    expect(body).not.toHaveProperty('intake');
    expect(body).not.toHaveProperty('investigation');
    expect(body).not.toHaveProperty('amount_minor');
  });

  it('shows support the case notes, but none on a sensitive case', async () => {
    const note = (id: string, text: string) =>
      createApp({ db, fetch: fixtureFetch(db, DEMO_SCOPE, () => NOW) }).request(
        `/api/v1/cases/${id}/notes`,
        {
          method: 'POST',
          headers: { 'x-dev-user': '810002', 'content-type': 'application/json' },
          body: JSON.stringify({ note: text }),
        },
        { ...env(), AUTH_MODE: 'dev' } as AppEnv,
      );
    const made = await create('case-key-0001');
    await investigate(made.id, 0.96);
    expect((await note(made.id, 'Customer called twice today.')).status).toBe(201);
    const open = await json(await call(`/cases/${made.id}`, '810003'));
    expect(open.notes.map((n: { note: string }) => n.note)).toEqual([
      'Customer called twice today.',
    ]);

    const held = await create('case-key-0002');
    await investigate(held.id, 0.96);
    await db.update(cases).set({ sensitive: true }).where(eq(cases.id, held.id));
    expect((await note(held.id, 'Possible structuring, MLRO informed.')).status).toBe(201);
    const hidden = await json(await call(`/cases/${held.id}`, '810003'));
    expect(hidden.notes).toEqual([]);
    expect(JSON.stringify(hidden)).not.toContain('MLRO');
  });

  it('shows a case that has not been investigated yet', async () => {
    const made = await create('case-key-0001');
    const body = await json(await call(`/cases/${made.id}`, '810001'));
    expect(body).toMatchObject({ view: 'full', state: 'queued', investigation: null });
  });

  it('returns 404 for an unknown case', async () => {
    expect((await call('/cases/cas_missing', '810002')).status).toBe(404);
  });
});

describe('POST /cases/{id}/retry', () => {
  const retry = (id: string, as: string, enqueueCase = vi.fn(async () => undefined)) =>
    createApp({ db, enqueueCase }).request(
      `/api/v1/cases/${id}/retry`,
      { method: 'POST', headers: { 'x-dev-user': as } },
      { ...env(), AUTH_MODE: 'dev' } as AppEnv,
    );

  const markFailed = (id: string) =>
    db.update(cases).set({ state: 'failed' }).where(eq(cases.id, id));

  it('queues a failed case again', async () => {
    const made = await create('case-key-0001');
    await markFailed(made.id);
    const enqueue = vi.fn(async () => undefined);
    const res = await retry(made.id, '810002', enqueue);
    expect(res.status).toBe(202);
    expect(enqueue).toHaveBeenCalledWith(made.id);
    expect((await json(res)).state).toBe('queued');
  });

  it('sends a case that is still queued to the queue again', async () => {
    const made = await create('case-key-0001');
    const enqueue = vi.fn(async () => undefined);
    const res = await retry(made.id, '810002', enqueue);
    expect(res.status).toBe(202);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it('refuses a case that is not failed', async () => {
    const made = await create('case-key-0001');
    await investigate(made.id, 0.96);
    expect((await retry(made.id, '810002')).status).toBe(409);
  });

  it('puts the case back to failed when the queue is down', async () => {
    const made = await create('case-key-0001');
    await markFailed(made.id);
    const res = await retry(
      made.id,
      '810002',
      vi.fn(async () => Promise.reject(new Error('down'))),
    );
    expect((await json(res)).state).toBe('failed');
  });

  it('is closed to support and unknown cases give 404', async () => {
    const made = await create('case-key-0001');
    await markFailed(made.id);
    expect((await retry(made.id, '810003')).status).toBe(403);
    expect((await retry('cas_missing', '810002')).status).toBe(404);
  });
});

describe('sensitive cases', () => {
  async function sensitiveCase() {
    const made = await create('case-key-0001');
    await investigate(made.id, 0.96);
    await db
      .update(cases)
      .set({ sensitive: true, queue: 'compliance' })
      .where(eq(cases.id, made.id));
    return made.id;
  }

  it('shows support and analysts only a neutral status', async () => {
    const id = await sensitiveCase();
    for (const user of ['810002', '810003']) {
      const body = await json(await call(`/cases/${id}`, user));
      expect(body).toMatchObject({
        view: 'support',
        status_text: 'This request is under review.',
        owner: 'Review team',
        notes: [],
      });
      expect(body.reply_draft).toContain("We're reviewing your");
      expect(JSON.stringify(body)).not.toContain('returning the money');
      expect(JSON.stringify(body)).not.toContain('compliance');
    }
  });

  it('gives holders of cases.view_sensitive the full view', async () => {
    const id = await sensitiveCase();
    const body = await json(await call(`/cases/${id}`, '810001'));
    expect(body).toMatchObject({ view: 'full', sensitive: true, queue: 'compliance' });
    expect(body.message_to_requester).toBe(SAFE_CUSTOMER_MESSAGE);
  });

  it('hides the outcome in the list and keeps the compliance queue to those allowed', async () => {
    const id = await sensitiveCase();
    const listed = await json(await call('/cases', '810003'));
    expect(listed.items.find((i: { id: string }) => i.id === id)).toMatchObject({
      outcome: null,
      confidence: null,
      disposition: null,
      queue: null,
    });
    expect((await json(await call('/cases?queue=compliance', '810002'))).items).toEqual([]);
    const queue = await json(await call('/cases?queue=compliance', '810001'));
    expect(queue.items.map((i: { id: string }) => i.id)).toEqual([id]);
    expect(queue.items[0]).toMatchObject({ outcome: 'reverse_debit', queue: 'compliance' });
  });

  it('refuses the trace, the proof and the actions to those not allowed', async () => {
    const id = await sensitiveCase();
    expect((await call(`/cases/${id}/trace`, '810002')).status).toBe(404);
    expect((await call(`/cases/${id}/trace`, '810003')).status).toBe(404);
    expect((await call(`/cases/${id}/proof`, '810002')).status).toBe(404);
    expect((await call(`/cases/${id}/trace`, '810001')).status).toBe(200);

    const full = await json(await call(`/cases/${id}`, '810001'));
    const actionId = full.actions[0].id;
    expect((await call(`/actions/${actionId}`, '810002')).status).toBe(404);
    const approvals = await json(await call('/approvals?state=all', '810002'));
    expect(approvals.items.map((a: { case_id: string }) => a.case_id)).not.toContain(id);
  });

  it('hides the outcome on the overview queue', async () => {
    const id = await sensitiveCase();
    const overview = await json(await call('/overview', '810003'));
    const row = overview.queue.find((r: { id: string }) => r.id === id);
    expect(row).toMatchObject({ outcome_key: null, outcome_label: null, confidence: null });
  });

  it('hides the outcome and reason of analyst actions in the audit log', async () => {
    const id = await sensitiveCase();
    const escalated = await createApp({
      db,
      fetch: fixtureFetch(db, DEMO_SCOPE, () => NOW),
    }).request(
      `/api/v1/cases/${id}/escalate`,
      {
        method: 'POST',
        headers: { 'x-dev-user': '810001', 'content-type': 'application/json' },
        body: JSON.stringify({ reason: 'AML review of the source of funds' }),
      },
      { ...env(), AUTH_MODE: 'dev' } as AppEnv,
    );
    expect(escalated.status).toBe(200);
    const asSupport = await json(await call('/audit/actions', '810003'));
    const row = asSupport.items.find((r: { case_id: string }) => r.case_id === id);
    expect(row).toMatchObject({ outcome: null, reason: null });
    const asAdmin = await json(await call('/audit/actions', '810001'));
    expect(asAdmin.items.find((r: { case_id: string }) => r.case_id === id).reason).toContain(
      'AML',
    );
  });

  it('sends only a neutral status in outbound events', async () => {
    const id = await sensitiveCase();
    await db.insert(webhookEndpoints).values({
      id: 'whe_test',
      workspaceId: DEMO_SCOPE.workspaceId,
      name: 'helpdesk',
      url: 'https://helpdesk.example/hooks',
      eventsJson: JSON.stringify(['case.decided', 'case.escalated']),
      secretCiphertext: 'x',
      secretIv: 'x',
      createdAt: NOW,
      updatedAt: NOW,
    });
    const deps = { db, scope: DEMO_SCOPE, now: () => NOW };
    await emitEvent(deps, {
      type: 'case.decided',
      caseId: id,
      data: { outcome: 'hold_for_compliance', confidence: 0.9, disposition: 'needs_review' },
    });
    await emitEvent(deps, { type: 'case.escalated', caseId: id, data: { reason: 'AML review' } });
    const rows = await db.select().from(webhookDeliveries);
    expect(rows.map((r) => JSON.parse(r.payloadJson))).toEqual([
      { case_id: id, ...NEUTRAL_EVENT_DATA },
      { case_id: id, ...NEUTRAL_EVENT_DATA },
    ]);
  });
});
