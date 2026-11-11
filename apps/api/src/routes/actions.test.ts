import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import type { AppEnv } from '../env';
import type { AuthUser } from '../types';
import { disputes, investigations } from '../db/schema';
import { generateSeed, seedDatabase } from '../seed';
import type { SeedData } from '../seed/context';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';

const NOW = Date.UTC(2026, 9, 10, 12);

let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];
let data: SeedData;
let r2: ReturnType<typeof createFakeR2>;
let enqueue: ReturnType<typeof vi.fn<(id: string) => Promise<void>>>;

beforeEach(async () => {
  ({ db, sqlite } = createTestDb());
  data = generateSeed({ seed: 1, now: NOW });
  await seedDatabase(db, { seed: 1, now: NOW });
  r2 = createFakeR2();
  enqueue = vi.fn(async () => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

function txnOf(type: string, reason?: string) {
  const demo = data.demoCases.find(
    (c) => c.expectedClassifiedType === type && (!reason || c.reasonCode === reason),
  )!;
  return data.transactions.find((t) => t.id === demo.transactionId)!;
}

interface DisputeOptions {
  status?: string;
  type?: string;
  reason?: string;
  investigation?: Partial<typeof investigations.$inferInsert> | null;
}

async function makeDispute(id: string, options: DisputeOptions = {}) {
  const txn = txnOf(options.type ?? 'failed_transfer_debit', options.reason);
  await db.insert(disputes).values({
    id,
    transactionId: txn.id,
    customerId: txn.customerId,
    reasonCode: 'other',
    amountMinor: txn.amountMinor,
    status: (options.status ?? 'awaiting_review') as 'queued',
    slaDueAt: NOW + 72 * 3_600_000,
    createdAt: NOW,
    updatedAt: NOW,
  });
  if (options.investigation !== null) {
    await db.insert(investigations).values({
      id: `inv_${id}`,
      disputeId: id,
      attempt: 1,
      status: 'completed',
      profile: 'onprem',
      model: 'm',
      outcome: 'auto_resolve',
      confidence: 0.95,
      recommendedAction: 'reverse_debit',
      reasoning: 'r'.repeat(60),
      customerMessage: 'We are returning the money that was taken for the failed transfer.',
      policyDisposition: 'needs_review',
      evidenceValid: true,
      startedAt: NOW,
      finishedAt: NOW,
      ...options.investigation,
    });
  }
  return txn;
}

function call(method: 'POST' | 'PATCH', path: string, body?: unknown, devUser?: AuthUser) {
  const env = {
    AUTH_MODE: 'dev',
    CACHE: createFakeKv().kv,
    EVIDENCE: r2.bucket,
    AI_PROFILES: '[]',
  } as unknown as AppEnv;
  return createApp({ db, devUser, enqueue }).request(
    `/api/v1${path}`,
    {
      method,
      headers: { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  );
}

const json = async (res: Response) => JSON.parse(await res.text());

function statusOf(id: string) {
  return (sqlite.prepare('select status from disputes where id = ?').get(id) as { status: string })
    .status;
}
function actionRows(id: string) {
  return sqlite
    .prepare(
      'select action, actor_email, override_action, reason from analyst_actions where dispute_id = ? order by created_at, id',
    )
    .all(id) as {
    action: string;
    actor_email: string;
    override_action: string | null;
    reason: string | null;
  }[];
}
function ledger(txnId: string) {
  return (
    sqlite
      .prepare('select entry_type as t from bank_ledger_entries where transaction_id = ?')
      .all(txnId) as { t: string }[]
  ).map((r) => r.t);
}

const viewer: AuthUser = { email: 'v@bank.test', role: 'viewer' };
const analyst: AuthUser = { email: 'ada@bank.test', role: 'analyst' };

describe('approve', () => {
  it('applies the recommended reversal, records the analyst and refreshes the case file', async () => {
    const txn = await makeDispute('dsp_1');
    const res = await call('POST', '/disputes/dsp_1/approve', {}, analyst);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.dispute).toMatchObject({
      status: 'resolved',
      resolved_by: 'analyst',
      resolution_action: 'reverse_debit',
    });
    expect(body.analyst_actions).toEqual([
      expect.objectContaining({ action: 'approve', actor_email: 'ada@bank.test' }),
    ]);
    expect(ledger(txn.id)).toEqual(['debit', 'reversal']);
    const stored = JSON.parse(r2.store.get('ws_demo/cases/dsp_1/case-file.json')!);
    expect(stored.dispute.status).toBe('resolved');
    expect(stored.analyst_actions).toHaveLength(1);
  });

  it('applies a duplicate refund', async () => {
    const txn = await makeDispute('dsp_1', {
      type: 'duplicate_charge',
      investigation: { recommendedAction: 'refund_duplicate' },
    });
    expect((await call('POST', '/disputes/dsp_1/approve', {})).status).toBe(200);
    expect(ledger(txn.id)).toContain('refund');
  });

  it('works on an escalated dispute and saves an edited message in the same step', async () => {
    await makeDispute('dsp_1', { status: 'escalated' });
    const message = 'Your transfer failed, so we have reversed the debit and your money is back.';
    const res = await call('POST', '/disputes/dsp_1/approve', { message });
    expect(res.status).toBe(200);
    expect((await json(res)).investigation.customer_message).toBe(message);
  });

  it('turns a reject recommendation into a rejected dispute without ledger changes', async () => {
    const txn = await makeDispute('dsp_1', {
      type: 'legitimate_transaction',
      reason: 'unauthorised',
      investigation: { outcome: 'reject', recommendedAction: 'none' },
    });
    const before = ledger(txn.id);
    const body = await json(await call('POST', '/disputes/dsp_1/approve', {}));
    expect(body.dispute).toMatchObject({
      status: 'rejected',
      resolution_action: 'none',
      resolved_by: 'analyst',
    });
    expect(ledger(txn.id)).toEqual(before);
  });

  it('returns 409 no_action when the agent recommended only a manual review', async () => {
    await makeDispute('dsp_1', {
      type: 'unauthorised_payment',
      investigation: { outcome: 'escalate', recommendedAction: 'manual_review' },
    });
    const res = await call('POST', '/disputes/dsp_1/approve', {});
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ error: { code: 'no_action' } });
    expect(statusOf('dsp_1')).toBe('awaiting_review');
    expect(actionRows('dsp_1')).toEqual([]);
  });

  it('returns 409 when there is no finished investigation', async () => {
    await makeDispute('dsp_1', { investigation: null });
    const res = await call('POST', '/disputes/dsp_1/approve', {});
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ error: { code: 'no_recommendation' } });
  });

  it.each(['queued', 'investigating', 'failed'])(
    'returns 409 invalid_state from %s',
    async (status) => {
      await makeDispute('dsp_1', { status });
      const res = await call('POST', '/disputes/dsp_1/approve', {});
      expect(res.status).toBe(409);
      expect(await json(res)).toMatchObject({
        error: { code: 'invalid_state', details: { status } },
      });
      expect(statusOf('dsp_1')).toBe(status);
    },
  );

  it('is a no-op that returns the current state when repeated', async () => {
    const txn = await makeDispute('dsp_1');
    await call('POST', '/disputes/dsp_1/approve', {});
    const entries = ledger(txn.id);
    const again = await call('POST', '/disputes/dsp_1/approve', {});
    expect(again.status).toBe(200);
    expect((await json(again)).dispute.status).toBe('resolved');
    expect(ledger(txn.id)).toEqual(entries);
    expect(actionRows('dsp_1')).toHaveLength(1);
  });

  it('writes nothing when the fix cannot be applied', async () => {
    const txn = await makeDispute('dsp_1', {
      type: 'legitimate_transaction',
      reason: 'duplicate',
      investigation: { recommendedAction: 'refund_duplicate' },
    });
    const before = ledger(txn.id);
    const res = await call('POST', '/disputes/dsp_1/approve', {});
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ error: { code: 'execution_failed' } });
    expect(statusOf('dsp_1')).toBe('awaiting_review');
    expect(ledger(txn.id)).toEqual(before);
    expect(actionRows('dsp_1')).toEqual([]);
  });

  it('validates the message and the dispute id', async () => {
    await makeDispute('dsp_1');
    expect((await call('POST', '/disputes/dsp_1/approve', { message: 'too short' })).status).toBe(
      400,
    );
    expect((await call('POST', '/disputes/dsp_nope/approve', {})).status).toBe(404);
  });
});

describe('override', () => {
  it('applies the chosen action and stores the reason and override action', async () => {
    const txn = await makeDispute('dsp_1', {
      type: 'unauthorised_payment',
      investigation: { outcome: 'escalate', recommendedAction: 'manual_review' },
    });
    const body = await json(
      await call('POST', '/disputes/dsp_1/override', {
        action: 'reverse_debit',
        reason: 'Customer confirmed by phone',
      }),
    );
    expect(body.dispute).toMatchObject({ status: 'resolved', resolution_action: 'reverse_debit' });
    expect(body.analyst_actions[0]).toMatchObject({
      action: 'override',
      override_action: 'reverse_debit',
      reason: 'Customer confirmed by phone',
    });
    expect(ledger(txn.id)).toContain('reversal');
    const entries = sqlite
      .prepare("select kind, payload_hash from ledger_entries where kind = 'analyst_action'")
      .all();
    expect(entries).toHaveLength(1);
  });

  it('rejects with action none', async () => {
    const txn = await makeDispute('dsp_1');
    const before = ledger(txn.id);
    const body = await json(
      await call('POST', '/disputes/dsp_1/override', {
        action: 'none',
        reason: 'Charge is valid' + '.',
      }),
    );
    expect(body.dispute).toMatchObject({ status: 'rejected', resolution_action: 'none' });
    expect(ledger(txn.id)).toEqual(before);
  });

  it('requires a reason of at least 10 characters after trimming', async () => {
    await makeDispute('dsp_1');
    for (const reason of ['', 'short', '   too short   ', 'x'.repeat(9)]) {
      const res = await call('POST', '/disputes/dsp_1/override', { action: 'none', reason });
      expect(res.status, reason).toBe(400);
    }
    expect(
      (await call('POST', '/disputes/dsp_1/override', { action: 'none', reason: 'x'.repeat(10) }))
        .status,
    ).toBe(200);
  });

  it('rejects unknown actions and missing fields', async () => {
    await makeDispute('dsp_1');
    expect(
      (
        await call('POST', '/disputes/dsp_1/override', {
          action: 'refund_all',
          reason: 'x'.repeat(20),
        })
      ).status,
    ).toBe(400);
    expect(
      (await call('POST', '/disputes/dsp_1/override', { reason: 'x'.repeat(20) })).status,
    ).toBe(400);
  });

  it('works from escalated, is a no-op on final disputes and 409 from other states', async () => {
    await makeDispute('dsp_esc', { status: 'escalated' });
    const body = { action: 'none', reason: 'Valid charge, confirmed' };
    expect((await call('POST', '/disputes/dsp_esc/override', body)).status).toBe(200);
    const again = await call('POST', '/disputes/dsp_esc/override', {
      ...body,
      action: 'reverse_debit',
    });
    expect(again.status).toBe(200);
    expect((await json(again)).dispute.resolution_action).toBe('none');
    expect(actionRows('dsp_esc')).toHaveLength(1);

    await makeDispute('dsp_q', { status: 'queued' });
    expect((await call('POST', '/disputes/dsp_q/override', body)).status).toBe(409);
  });

  it('keeps ledger, dispute and action row together when the fix cannot be applied', async () => {
    await makeDispute('dsp_1', { type: 'legitimate_transaction', reason: 'duplicate' });
    const res = await call('POST', '/disputes/dsp_1/override', {
      action: 'refund_duplicate',
      reason: 'Looks like a duplicate to me',
    });
    expect(res.status).toBe(409);
    expect(actionRows('dsp_1')).toEqual([]);
    expect(statusOf('dsp_1')).toBe('awaiting_review');
  });
});

describe('escalate', () => {
  it('moves awaiting_review to escalated and records the reason', async () => {
    await makeDispute('dsp_1');
    const body = await json(
      await call('POST', '/disputes/dsp_1/escalate', { reason: 'Needs the fraud team' }),
    );
    expect(body.dispute.status).toBe('escalated');
    expect(body.analyst_actions[0]).toMatchObject({
      action: 'escalate',
      reason: 'Needs the fraud team',
    });
  });

  it('is idempotent and also a no-op on final disputes', async () => {
    await makeDispute('dsp_1');
    const req = { reason: 'Needs the fraud team' };
    await call('POST', '/disputes/dsp_1/escalate', req);
    const again = await call('POST', '/disputes/dsp_1/escalate', req);
    expect(again.status).toBe(200);
    expect(actionRows('dsp_1')).toHaveLength(1);

    await makeDispute('dsp_done', { status: 'resolved' });
    const done = await call('POST', '/disputes/dsp_done/escalate', req);
    expect(done.status).toBe(200);
    expect(statusOf('dsp_done')).toBe('resolved');
    expect(actionRows('dsp_done')).toEqual([]);
  });

  it.each(['queued', 'investigating', 'failed'])('returns 409 from %s', async (status) => {
    await makeDispute('dsp_1', { status });
    expect(
      (await call('POST', '/disputes/dsp_1/escalate', { reason: 'Needs the fraud team' })).status,
    ).toBe(409);
  });

  it('requires a reason', async () => {
    await makeDispute('dsp_1');
    expect((await call('POST', '/disputes/dsp_1/escalate', { reason: 'short' })).status).toBe(400);
    expect((await call('POST', '/disputes/dsp_1/escalate', {})).status).toBe(400);
  });
});

describe('edit message', () => {
  it('replaces the draft message and logs the edit', async () => {
    await makeDispute('dsp_1');
    const message = 'We are sorry for the trouble. Your money will be back within one working day.';
    const res = await call('PATCH', '/disputes/dsp_1/message', { message });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.investigation.customer_message).toBe(message);
    expect(body.analyst_actions[0]).toMatchObject({ action: 'edit_message', reason: null });
    expect(
      JSON.parse(r2.store.get('ws_demo/cases/dsp_1/case-file.json')!).investigation
        .customer_message,
    ).toBe(message);
  });

  it('validates length and trims whitespace', async () => {
    await makeDispute('dsp_1');
    expect((await call('PATCH', '/disputes/dsp_1/message', { message: 'short' })).status).toBe(400);
    expect(
      (await call('PATCH', '/disputes/dsp_1/message', { message: 'x'.repeat(801) })).status,
    ).toBe(400);
    const padded = `   ${'a'.repeat(30)}   `;
    expect(
      (await json(await call('PATCH', '/disputes/dsp_1/message', { message: padded })))
        .investigation.customer_message,
    ).toBe('a'.repeat(30));
  });

  it('works while escalated but not after resolution or before review', async () => {
    const message = 'We are looking into this and will update you very soon.';
    await makeDispute('dsp_esc', { status: 'escalated' });
    expect((await call('PATCH', '/disputes/dsp_esc/message', { message })).status).toBe(200);
    for (const status of ['resolved', 'rejected', 'queued', 'investigating', 'failed']) {
      await makeDispute(`dsp_${status}`, { status });
      expect(
        (await call('PATCH', `/disputes/dsp_${status}/message`, { message })).status,
        status,
      ).toBe(409);
    }
  });

  it('returns 409 when no draft exists yet and 404 for unknown disputes', async () => {
    await makeDispute('dsp_1', { investigation: null });
    const message = 'We are looking into this and will update you very soon.';
    expect((await call('PATCH', '/disputes/dsp_1/message', { message })).status).toBe(409);
    expect((await call('PATCH', '/disputes/dsp_nope/message', { message })).status).toBe(404);
  });
});

describe('retry', () => {
  it('requeues a failed dispute and enqueues the job', async () => {
    await makeDispute('dsp_1', {
      status: 'failed',
      investigation: { status: 'failed', error: 'x' },
    });
    const res = await call('POST', '/disputes/dsp_1/retry');
    expect(res.status).toBe(200);
    expect((await json(res)).dispute.status).toBe('queued');
    expect(enqueue).toHaveBeenCalledWith('dsp_1');
    expect(actionRows('dsp_1')).toEqual([
      expect.objectContaining({ action: 'retry', actor_email: 'dev@local' }),
    ]);
  });

  it('is a no-op when a retry is already underway', async () => {
    for (const status of ['queued', 'investigating']) {
      await makeDispute(`dsp_${status}`, { status });
      const res = await call('POST', `/disputes/dsp_${status}/retry`);
      expect(res.status).toBe(200);
      expect((await json(res)).dispute.status).toBe(status);
    }
    expect(enqueue).not.toHaveBeenCalled();
  });

  it.each(['awaiting_review', 'escalated', 'resolved', 'rejected'])(
    'returns 409 from %s',
    async (status) => {
      await makeDispute('dsp_1', { status });
      const res = await call('POST', '/disputes/dsp_1/retry');
      expect(res.status).toBe(409);
      expect(enqueue).not.toHaveBeenCalled();
      expect(statusOf('dsp_1')).toBe(status);
    },
  );

  it('marks the dispute failed again when enqueueing fails', async () => {
    await makeDispute('dsp_1', { status: 'failed', investigation: { status: 'failed' } });
    enqueue.mockRejectedValueOnce(new Error('queue down'));
    const res = await call('POST', '/disputes/dsp_1/retry');
    expect(res.status).toBe(200);
    expect(statusOf('dsp_1')).toBe('failed');
  });
});

describe('permissions', () => {
  it.each([
    ['POST', '/disputes/dsp_1/approve', {}],
    ['POST', '/disputes/dsp_1/override', { action: 'none', reason: 'x'.repeat(12) }],
    ['POST', '/disputes/dsp_1/escalate', { reason: 'x'.repeat(12) }],
    ['PATCH', '/disputes/dsp_1/message', { message: 'x'.repeat(30) }],
    ['POST', '/disputes/dsp_1/retry', undefined],
  ] as const)('forbids viewers on %s %s', async (method, path, body) => {
    await makeDispute('dsp_1');
    const res = await call(method, path, body, viewer);
    expect(res.status).toBe(403);
    expect(statusOf('dsp_1')).toBe('awaiting_review');
    expect(actionRows('dsp_1')).toEqual([]);
  });

  it('allows analysts', async () => {
    await makeDispute('dsp_1');
    expect(
      (await call('POST', '/disputes/dsp_1/escalate', { reason: 'x'.repeat(12) }, analyst)).status,
    ).toBe(200);
  });
});
