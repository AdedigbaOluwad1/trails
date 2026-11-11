import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigService } from '../config/service';
import { DEMO_SCOPE } from '../db/scope';
import { actions } from '../db/schema';
import { eq } from 'drizzle-orm';
import { getCaseById } from '../db/repos/cases';
import { listCaseEntries } from '../db/repos/ledger';
import { webhookEndpoints } from '../db/schema';
import { deriveWorkspaceKey, sealSecret, secretContext } from '../security/secrets';
import { createApp } from '../app';
import { staff } from '../db/schema';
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

const NOW = Date.UTC(2026, 9, 10, 12);
const MASTER = 'm'.repeat(40);
const SECRET = 'whsec_test';
let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];
let config: ConfigService;
let intake: Record<string, unknown>;
const env = () =>
  ({
    EVIDENCE: createFakeR2().bucket,
    AI_PROFILES: '[]',
    CACHE: createFakeKv().kv,
    SECRETS_MASTER_KEY: MASTER,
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
  const key = await deriveWorkspaceKey(MASTER, 'ws_demo');
  const sealed = await sealSecret(key, SECRET, secretContext('ws_demo', 'whk_core'));
  await db.insert(webhookEndpoints).values({
    id: 'whk_core',
    workspaceId: 'ws_demo',
    name: 'core_banking',
    url: 'https://core.example/hooks',
    eventsJson: '[]',
    secretCiphertext: sealed.ciphertext,
    secretIv: sealed.iv,
    status: 'active',
    createdAt: NOW,
    updatedAt: NOW,
  });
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

function open() {
  sqlite
    .prepare(`update workspaces set shadow_mode = 0, auto_execute_enabled = 1 where id = 'ws_demo'`)
    .run();
}

function fakeFetch(results: (number | Error)[] = [200]) {
  const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(url),
      headers: init?.headers as Record<string, string>,
      body: String(init?.body),
    });
    const next = results[Math.min(calls.length - 1, results.length - 1)]!;
    if (next instanceof Error) throw next;
    return new Response('{}', { status: next });
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

async function investigated(confidence = 0.96) {
  const made = await createCase(
    { db, scope: DEMO_SCOPE, now: () => NOW },
    { caseType: 'payment-not-credited', intake, idempotencyKey: `case-key-${Math.random()}` },
  );
  await handleQueue(
    batch(INVESTIGATION_QUEUE, message({ workspaceId: DEMO_SCOPE.workspaceId, caseId: made.id })),
    env(),
    deps(script(confidence)),
  );
  const rows = await db.select().from(actions).where(eq(actions.caseId, made.id));
  return { caseId: made.id, action: rows[0]! };
}

function http(method: string, path: string, as: string, payload?: unknown, fetchFn?: typeof fetch) {
  return createApp({ db, fetch: fetchFn }).request(
    `/api/v1${path}`,
    {
      method,
      headers: { 'x-dev-user': as, 'content-type': 'application/json' },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    },
    { ...env(), AUTH_MODE: 'dev' } as AppEnv,
  );
}

const json = async (res: Response) => JSON.parse(await res.text());
const ADMIN = '810001';
const ANALYST = '810002';
const SUPPORT = '810003';

describe('approval queue', () => {
  it('lists waiting actions for analysts only', async () => {
    open();
    const { action } = await investigated();
    const page = await json(await http('GET', '/approvals', ANALYST));
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({ id: action.id, state: 'awaiting_approval' });
    expect((await http('GET', '/approvals', SUPPORT)).status).toBe(403);
    expect((await http('GET', `/actions/${action.id}`, SUPPORT)).status).toBe(403);
    const one = await json(await http('GET', `/actions/${action.id}`, ANALYST));
    expect(one.payload).toMatchObject({ reference: action.id });
    expect(one.events.map((e: { state: string }) => e.state)).toEqual([
      'proposed',
      'awaiting_approval',
    ]);
  });

  it('shows shadow actions on their own filter', async () => {
    await investigated();
    expect((await json(await http('GET', '/approvals', ANALYST))).total).toBe(0);
    expect((await json(await http('GET', '/approvals?state=shadow', ANALYST))).total).toBe(1);
  });

  it('approves, delivers and resolves the case', async () => {
    open();
    const { caseId, action } = await investigated();
    const sent = fakeFetch();
    const res = await http('POST', `/actions/${action.id}/approve`, ANALYST, {}, sent.fn);
    expect(res.status).toBe(200);
    expect((await json(res)).state).toBe('confirmed');
    expect(sent.calls).toHaveLength(1);
    expect((await getCaseById(db, DEMO_SCOPE, caseId))?.state).toBe('resolved');
    expect((await http('POST', `/actions/${action.id}/approve`, ANALYST, {}, sent.fn)).status).toBe(
      409,
    );
    expect(sent.calls).toHaveLength(1);
  });

  it('needs a real reason to reject and blocks support from deciding', async () => {
    open();
    const { action } = await investigated();
    expect(
      (await http('POST', `/actions/${action.id}/reject`, ANALYST, { reason: 'no' })).status,
    ).toBe(400);
    expect(
      (
        await http('POST', `/actions/${action.id}/reject`, SUPPORT, {
          reason: 'Not a real failure',
        })
      ).status,
    ).toBe(403);
    const res = await http('POST', `/actions/${action.id}/reject`, ANALYST, {
      reason: 'Customer withdrew the claim',
    });
    expect((await json(res)).state).toBe('rejected');
  });
});

describe('admins cannot decide', () => {
  it('refuses an admin on approve, reject, override and reveal, and lets an analyst through', async () => {
    open();
    const { caseId, action } = await investigated();
    const sent = fakeFetch();
    expect((await http('POST', `/actions/${action.id}/approve`, ADMIN, {}, sent.fn)).status).toBe(
      403,
    );
    expect(
      (
        await http('POST', `/actions/${action.id}/reject`, ADMIN, {
          reason: 'An admin cannot reject this',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await http('POST', `/cases/${caseId}/override`, ADMIN, {
          outcome: 'reverse_debit',
          reason: 'An admin cannot override this',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await http('POST', `/cases/${caseId}/reveal`, ADMIN, {
          field: 'customer_id',
          reason: 'An admin cannot reveal this',
        })
      ).status,
    ).toBe(403);
    expect(sent.calls).toHaveLength(0);
    expect((await http('POST', `/actions/${action.id}/approve`, ANALYST, {}, sent.fn)).status).toBe(
      200,
    );
  });
});

describe('case decisions', () => {
  it('overrides the outcome with a reason and withdraws the open action', async () => {
    open();
    const { caseId, action } = await investigated();
    const bad = await http('POST', `/cases/${caseId}/override`, ANALYST, {
      outcome: 'nope',
      reason: 'Wrong outcome chosen',
    });
    expect(bad.status).toBe(400);
    expect(
      (
        await http('POST', `/cases/${caseId}/override`, SUPPORT, {
          outcome: 'manual_review',
          reason: 'Needs a closer look',
        })
      ).status,
    ).toBe(403);
    const res = await http('POST', `/cases/${caseId}/override`, ANALYST, {
      outcome: 'manual_review',
      reason: 'Needs a closer look',
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.investigation.decision.outcome).toBe('manual_review');
    expect(body.state).toBe('awaiting_review');
    const one = await json(await http('GET', `/actions/${action.id}`, ANALYST));
    expect(one.state).toBe('rejected');
    const kinds = (await listCaseEntries(db, DEMO_SCOPE, caseId)).map((e) => e.kind);
    expect(kinds).toContain('analyst_action');
  });

  it('escalates for analysts and only records a request for support', async () => {
    open();
    const { caseId } = await investigated();
    const asked = await json(
      await http('POST', `/cases/${caseId}/escalate`, SUPPORT, { reason: 'Customer is upset' }),
    );
    expect(asked.state).toBe('awaiting_review');
    const done = await json(
      await http('POST', `/cases/${caseId}/escalate`, ANALYST, { reason: 'Looks like fraud' }),
    );
    expect(done.state).toBe('escalated');
    expect(
      (await http('POST', `/cases/${caseId}/escalate`, ANALYST, { reason: 'Looks like fraud' }))
        .status,
    ).toBe(409);
  });

  it('adds notes and reveals a value only with a reason, logging both', async () => {
    const { caseId } = await investigated();
    const note = await http('POST', `/cases/${caseId}/notes`, SUPPORT, {
      note: 'Called the customer',
    });
    expect(note.status).toBe(201);
    expect((await json(note)).note).toBe('Called the customer');

    expect(
      (
        await http('POST', `/cases/${caseId}/reveal`, SUPPORT, {
          field: 'customer_id',
          reason: 'Verify caller identity',
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await http('POST', `/cases/${caseId}/reveal`, ANALYST, {
          field: 'customer_id',
          reason: 'x',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http('POST', `/cases/${caseId}/reveal`, ANALYST, {
          field: 'nothing',
          reason: 'Verify caller identity',
        })
      ).status,
    ).toBe(404);
    const shown = await json(
      await http('POST', `/cases/${caseId}/reveal`, ANALYST, {
        field: 'customer_id',
        reason: 'Verify caller identity',
      }),
    );
    expect(shown.value).toBe(intake.customer_id);
    const kinds = (await listCaseEntries(db, DEMO_SCOPE, caseId)).map((e) => e.kind);
    expect(kinds).toContain('access');
  });
});
