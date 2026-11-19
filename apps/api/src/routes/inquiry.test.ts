import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { ConfigService } from '../config/service';
import { cases, staff } from '../db/schema';
import { DEMO_SCOPE } from '../db/scope';
import type { AppEnv } from '../env';
import { handleQueue, type ConsumerDeps } from '../queue/consumer';
import { INVESTIGATION_QUEUE } from '../queue/names';
import { generateSeed, seedDatabase } from '../seed';
import { createCase } from '../services/cases';
import { importPack } from '../services/packs';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';
import { fixtureFetch } from '../test/demoFetch';
import { createScriptedProvider, stepIdsFrom, toolTurn } from '../test/fakeProvider';
import type { ChatRequest } from '../ai/provider';

const NOW = Date.now() - 2 * 24 * 3_600_000;
let db: ReturnType<typeof createTestDb>['db'];
let config: ConfigService;
let intake: Record<string, unknown>;
const enqueued: string[] = [];

const env = () =>
  ({
    EVIDENCE: createFakeR2().bucket,
    AI_PROFILES: '[]',
    CACHE: createFakeKv().kv,
    AUTH_MODE: 'dev',
  }) as unknown as AppEnv;

beforeEach(async () => {
  ({ db } = createTestDb());
  enqueued.length = 0;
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
  await db.insert(staff).values({
    id: 'tunde',
    workspaceId: 'ws_demo',
    staffId: '810002',
    name: 'tunde',
    email: 'tunde@bank.example',
    role: 'analyst',
    status: 'active',
    createdAt: NOW,
    lastSignInAt: NOW,
  });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

function decideWith(outcome: string, seen: ChatRequest[]) {
  return createScriptedProvider([
    toolTurn([
      { id: 'a', name: 'get_ledger_entries', arguments: {} },
      { id: 'b', name: 'get_settlement_status', arguments: {} },
    ]),
    (request) => {
      seen.push(request);
      const ids = stepIdsFrom(request);
      return toolTurn([
        {
          name: 'submit_decision',
          arguments: {
            outcome,
            confidence: 0.96,
            risk_level: 'low',
            reasoning: 'The debit exists and the settlement record does not show the credit.',
            evidence: [
              { tool_call_id: ids[0], claim: 'A debit exists.', path: 'summary.has_debit' },
              { tool_call_id: ids[1], claim: 'Settlement status.', path: 'status' },
            ],
            customer_message: 'We are checking your transfer with the receiving bank.',
          },
        },
      ]);
    },
  ]).provider;
}

async function investigate(
  caseId: string,
  outcome: string,
  seen: ChatRequest[] = [],
  clock: () => number = () => NOW,
) {
  const provider = decideWith(outcome, seen);
  const deps: ConsumerDeps = {
    db,
    config,
    now: clock,
    fetch: fixtureFetch(db, DEMO_SCOPE, clock),
    getProvider: async (name) => ({ profile: { name, model: 'scripted' }, provider }),
  };
  const noop = () => undefined;
  await handleQueue(
    {
      queue: INVESTIGATION_QUEUE,
      messages: [
        {
          id: 'm',
          timestamp: new Date(),
          body: { workspaceId: DEMO_SCOPE.workspaceId, caseId },
          attempts: 1,
          ack: noop,
          retry: noop,
        },
      ],
      ackAll: noop,
      retryAll: noop,
    } as unknown as MessageBatch<unknown>,
    env(),
    deps,
  );
}

function call(path: string, init: RequestInit = {}) {
  const app = createApp({
    db,
    fetch: fixtureFetch(db, DEMO_SCOPE, () => NOW),
    enqueueCase: async (caseId) => {
      enqueued.push(caseId);
    },
  });
  return app.request(
    `/api/v1${path}`,
    { ...init, headers: { ...(init.headers as Record<string, string>), 'x-dev-user': '810002' } },
    env(),
  );
}

const post = (path: string, body: unknown) =>
  call(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('inquiries with outside parties', () => {
  it('drafts from bound fields, waits for an answer, and feeds it back to the rules', async () => {
    const made = await createCase(
      { db, scope: DEMO_SCOPE, now: () => NOW },
      { caseType: 'payment-not-credited', intake, idempotencyKey: 'inq-1' },
    );
    await investigate(made.id, 'ask_receiving_bank');

    const before = (await (await call(`/cases/${made.id}`)).json()) as {
      state: string;
      actions: {
        id: string;
        action_key: string;
        state: string;
        payload: Record<string, unknown>;
      }[];
    };
    expect(before.state).toBe('awaiting_review');
    const inquiry = before.actions.find((a) => a.action_key === 'ask_receiving_bank')!;
    expect(inquiry.state).toBe('awaiting_approval');

    expect((await post(`/actions/${inquiry.id}/approve`, {})).status).toBe(200);
    const sent = (await (await call(`/actions/${inquiry.id}`)).json()) as {
      state: string;
      payload: Record<string, unknown>;
    };
    expect(sent.state).toBe('sent');
    expect((sent as unknown as { inquiry: unknown }).inquiry).toEqual({
      party: 'the receiving bank',
      question:
        'Please confirm whether this transfer was credited to the beneficiary account, and if so when.',
      answers: ['confirmed_credited', 'confirmed_not_credited', 'no_response'],
    });
    expect(Object.keys(sent.payload).sort()).toEqual([
      'amount_minor',
      'follow_up_by',
      'settlement_status',
      'transaction_id',
    ]);
    expect(sent.payload.transaction_id).toBe(intake.transaction_id);
    expect(JSON.stringify(sent.payload)).not.toContain('receiving bank');

    const overview = (await (await call('/overview')).json()) as {
      inquiries: { open: number; overdue: number };
    };
    expect(overview.inquiries).toEqual({ open: 1, overdue: 1 });
    expect(((await (await call(`/cases/${made.id}`)).json()) as { state: string }).state).toBe(
      'awaiting_review',
    );

    expect((await post(`/actions/${inquiry.id}/answer`, { answer: 'maybe' })).status).toBe(400);
    const answered = await post(`/actions/${inquiry.id}/answer`, {
      answer: 'confirmed_credited',
      note: 'Called the bank at 10:15',
    });
    expect(answered.status).toBe(200);
    expect(((await answered.json()) as { state: string }).state).toBe('confirmed');
    expect(enqueued).toEqual([made.id]);
    expect((await db.select().from(cases).where(eq(cases.id, made.id)))[0]!.state).toBe('queued');
    expect((await post(`/actions/${inquiry.id}/answer`, { answer: 'no_response' })).status).toBe(
      409,
    );

    const seen: ChatRequest[] = [];
    await investigate(made.id, 'reverse_debit', seen, () => Date.now());
    const prompt = seen[0]!.messages
      .map((m) => (typeof m.content === 'string' ? m.content : ''))
      .join('\n');
    expect(prompt).toContain(
      'inquiry ask_receiving_bank (the receiving bank) answered: confirmed_credited',
    );

    const after = (await (await call(`/cases/${made.id}`)).json()) as {
      state: string;
      investigation: { disposition: string; attempt: number };
    };
    expect(after.investigation.attempt).toBe(2);
    expect(after.investigation.disposition).toBe('needs_review');
    expect(after.state).toBe('awaiting_review');
  });
});
