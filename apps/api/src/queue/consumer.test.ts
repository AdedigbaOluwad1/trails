import { DEMO_SCOPE } from '../db/scope';
import { toPackDecision } from '../test/packDecision';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../env';
import { ConfigService } from '../config/service';
import { disputes } from '../db/schema';
import { getDisputeById } from '../db/repos/disputes';
import { getLatestInvestigation } from '../db/repos/investigations';
import { generateSeed, seedDatabase } from '../seed';
import type { SeedData } from '../seed/context';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';
import {
  createScriptedProvider,
  stepIdsFrom,
  toolTurn,
  type ScriptEntry,
} from '../test/fakeProvider';
import { handleQueue, type ConsumerDeps } from './consumer';
import { INVESTIGATION_DLQ, INVESTIGATION_QUEUE } from './names';

const NOW = Date.UTC(2026, 9, 10, 12);

let db: ReturnType<typeof createTestDb>['db'];
let data: SeedData;
let r2: ReturnType<typeof createFakeR2>;
let config: ConfigService;
const env = () => ({ EVIDENCE: r2.bucket, AI_PROFILES: '[]' }) as unknown as AppEnv;

beforeEach(async () => {
  ({ db } = createTestDb());
  data = generateSeed({ seed: 1, now: NOW });
  await seedDatabase(db, { seed: 1, now: NOW });
  r2 = createFakeR2();
  config = new ConfigService({
    db,
    scope: DEMO_SCOPE,
    kv: createFakeKv().kv,
    aiActiveProfileFallback: 'onprem',
    now: () => NOW,
  });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

async function queueDispute(id: string, type = 'failed_transfer_debit') {
  const demo = data.demoCases.find((c) => c.expectedClassifiedType === type)!;
  const txn = data.transactions.find((t) => t.id === demo.transactionId)!;
  await db.insert(disputes).values({
    id,
    transactionId: txn.id,
    customerId: txn.customerId,
    reasonCode: demo.reasonCode,
    customerNotes: demo.customerNotes,
    amountMinor: txn.amountMinor,
    status: 'queued',
    slaDueAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
  });
  return txn;
}

function goodScript(): ScriptEntry[] {
  return [
    toolTurn([
      { id: 'c1', name: 'get_ledger_entries', arguments: {} },
      { id: 'c2', name: 'get_settlement_status', arguments: {} },
    ]),
    (request) => {
      const ids = stepIdsFrom(request);
      return toolTurn([
        {
          name: 'submit_decision',
          arguments: toPackDecision(
            {
              classified_type: 'failed_transfer_debit',
              outcome: 'auto_resolve',
              confidence: 0.96,
              risk_level: 'low',
              fraud_suspected: false,
              recommended_action: 'reverse_debit',
              reasoning:
                'The transfer failed at settlement while the account was debited and nothing was returned.',
              evidence: [
                { tool_call_id: ids[0], claim: 'Debit without reversal.' },
                { tool_call_id: ids[1], claim: 'Settlement failed.' },
              ],
              customer_message:
                'Your transfer failed after your account was debited, so we are returning the money.',
            },
            request,
          ),
        },
      ]);
    },
  ];
}

function providerDeps(script: ScriptEntry[]): ConsumerDeps {
  const { provider } = createScriptedProvider(script);
  return {
    db,
    config,
    now: () => NOW,
    getProvider: async (name) => ({ profile: { name, model: 'scripted' }, provider }),
  };
}

function message(body: unknown, attempts = 1) {
  return { id: 'm', timestamp: new Date(), body, attempts, ack: vi.fn(), retry: vi.fn() };
}

function batch(queue: string, messages: ReturnType<typeof message>[]) {
  return {
    queue,
    messages,
    metadata: {},
    ackAll: vi.fn(),
    retryAll: vi.fn(),
  } as unknown as MessageBatch<unknown> & { ackAll: ReturnType<typeof vi.fn> };
}

describe('investigation queue', () => {
  it('processes a message and acks it', async () => {
    await queueDispute('dsp_1');
    const msg = message({ disputeId: 'dsp_1' });
    await handleQueue(batch(INVESTIGATION_QUEUE, [msg]), env(), providerDeps(goodScript()));
    expect(msg.ack).toHaveBeenCalledOnce();
    expect(msg.retry).not.toHaveBeenCalled();
    expect((await getDisputeById(db, DEMO_SCOPE, 'dsp_1'))!.status).toBe('resolved');
  });

  it('acks a repeat delivery of a finished dispute without doing any work', async () => {
    await queueDispute('dsp_1');
    await handleQueue(
      batch(INVESTIGATION_QUEUE, [message({ disputeId: 'dsp_1' })]),
      env(),
      providerDeps(goodScript()),
    );
    const again = message({ disputeId: 'dsp_1' });
    await handleQueue(
      batch(INVESTIGATION_QUEUE, [again]),
      env(),
      providerDeps([new Error('must not be called')]),
    );
    expect(again.ack).toHaveBeenCalledOnce();
    expect(again.retry).not.toHaveBeenCalled();
  });

  it('retries a failed message with a delay that grows with the attempt number', async () => {
    await queueDispute('dsp_1');
    const first = message({ disputeId: 'dsp_1' }, 1);
    await handleQueue(
      batch(INVESTIGATION_QUEUE, [first]),
      env(),
      providerDeps([new Error('provider down')]),
    );
    expect(first.retry).toHaveBeenCalledWith({ delaySeconds: 5 });
    expect(first.ack).not.toHaveBeenCalled();

    const third = message({ disputeId: 'dsp_1' }, 3);
    await handleQueue(
      batch(INVESTIGATION_QUEUE, [third]),
      env(),
      providerDeps([new Error('provider down')]),
    );
    expect(third.retry).toHaveBeenCalledWith({ delaySeconds: 15 });
  });

  it('handles each message on its own: one failure does not block the others', async () => {
    await queueDispute('dsp_ok');
    await queueDispute('dsp_bad', 'duplicate_charge');
    const good = message({ disputeId: 'dsp_ok' });
    const bad = message({ disputeId: 'dsp_bad' });
    const scripts = new Map<string, ScriptEntry[]>([
      ['dsp_ok', goodScript()],
      ['dsp_bad', [new Error('nope')]],
    ]);
    let current = '';
    const providers = new Map(
      [...scripts].map(([id, script]) => [id, createScriptedProvider(script).provider]),
    );
    const deps: ConsumerDeps = {
      db,
      config,
      now: () => NOW,
      getProvider: async (name) => ({
        profile: { name, model: 'scripted' },
        provider: {
          chat: async (request) => {
            const user = request.messages[1];
            current =
              user?.role === 'user' && user.content.includes('dsp_bad') ? 'dsp_bad' : 'dsp_ok';
            return providers.get(current)!.chat(request);
          },
        },
      }),
    };
    await handleQueue(batch(INVESTIGATION_QUEUE, [good, bad]), env(), deps);
    expect(good.ack).toHaveBeenCalledOnce();
    expect(bad.retry).toHaveBeenCalledOnce();
    expect((await getDisputeById(db, DEMO_SCOPE, 'dsp_ok'))!.status).toBe('resolved');
  });

  it('acks and drops messages with an invalid body', async () => {
    const msgs = [message(null), message({ disputeId: 42 }), message({})];
    await handleQueue(batch(INVESTIGATION_QUEUE, msgs), env(), providerDeps([]));
    for (const m of msgs) {
      expect(m.ack).toHaveBeenCalledOnce();
      expect(m.retry).not.toHaveBeenCalled();
    }
  });

  it('acks everything from an unknown queue', async () => {
    const b = batch('some-other-queue', [message({ disputeId: 'dsp_1' })]);
    await handleQueue(b, env(), providerDeps([]));
    expect(b.ackAll).toHaveBeenCalledOnce();
  });
});

describe('dead-letter queue', () => {
  it('marks the dispute failed and keeps the error on the investigation', async () => {
    await queueDispute('dsp_1');
    for (const attempts of [1, 2, 3]) {
      const m = message({ disputeId: 'dsp_1' }, attempts);
      await handleQueue(
        batch(INVESTIGATION_QUEUE, [m]),
        env(),
        providerDeps([new Error('provider down')]),
      );
      expect(m.retry).toHaveBeenCalled();
    }
    expect((await getDisputeById(db, DEMO_SCOPE, 'dsp_1'))!.status).toBe('investigating');

    const dead = message({ disputeId: 'dsp_1' }, 4);
    await handleQueue(batch(INVESTIGATION_DLQ, [dead]), env(), providerDeps([]));

    expect(dead.ack).toHaveBeenCalledOnce();
    expect((await getDisputeById(db, DEMO_SCOPE, 'dsp_1'))!.status).toBe('failed');
    const latest = (await getLatestInvestigation(db, DEMO_SCOPE, 'dsp_1'))!;
    expect(latest.status).toBe('failed');
    expect(latest.error).toBeTruthy();
    expect(latest.attempt).toBe(3);
  });

  it('records an error even when no investigation ever started', async () => {
    await queueDispute('dsp_1');
    const dead = message({ disputeId: 'dsp_1' }, 4);
    await handleQueue(batch(INVESTIGATION_DLQ, [dead]), env(), providerDeps([]));
    expect((await getDisputeById(db, DEMO_SCOPE, 'dsp_1'))!.status).toBe('failed');
    const latest = (await getLatestInvestigation(db, DEMO_SCOPE, 'dsp_1'))!;
    expect(latest).toMatchObject({ status: 'failed', attempt: 1 });
    expect(latest.error).toContain('could not be started');
  });

  it('leaves finished disputes alone and acks unknown ones', async () => {
    await queueDispute('dsp_1');
    await handleQueue(
      batch(INVESTIGATION_QUEUE, [message({ disputeId: 'dsp_1' })]),
      env(),
      providerDeps(goodScript()),
    );
    const a = message({ disputeId: 'dsp_1' });
    const b = message({ disputeId: 'dsp_missing' });
    await handleQueue(batch(INVESTIGATION_DLQ, [a, b]), env(), providerDeps([]));
    expect(a.ack).toHaveBeenCalledOnce();
    expect(b.ack).toHaveBeenCalledOnce();
    expect((await getDisputeById(db, DEMO_SCOPE, 'dsp_1'))!.status).toBe('resolved');
  });
});
