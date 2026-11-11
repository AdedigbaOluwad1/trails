import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigService } from '../config/service';
import { DEMO_SCOPE } from '../db/scope';
import { eq } from 'drizzle-orm';
import { actions, caseTypeVersions } from '../db/schema';
import { getCaseById } from '../db/repos/cases';
import { listActionEvents } from '../db/repos/caseActions';
import { listCaseEntries } from '../db/repos/ledger';
import { webhookDeliveries, webhookEndpoints } from '../db/schema';
import { deriveWorkspaceKey, sealSecret, secretContext } from '../security/secrets';
import { verifySignature } from '../services/intakeEndpoints';
import { approveAction, confirmAction, proposeActions, rejectAction } from './executor';
import { getLatestInvestigationForCase } from '../db/repos/investigations';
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
import { caseTypeDefinitionSchema } from '../schemas/caseTypes';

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

const executor = (fetchFn: typeof fetch = fakeFetch().fn, maxAttempts = 3) => ({
  db,
  scope: DEMO_SCOPE,
  masterKey: MASTER,
  fetch: fetchFn,
  now: () => NOW,
  maxAttempts,
});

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

const states = async (id: string) =>
  (await listActionEvents(db, DEMO_SCOPE, id)).map((event) => event.state);

describe('action executor', () => {
  it('writes the payload and sends nothing in shadow mode', async () => {
    const sent = fakeFetch();
    const { caseId, action } = await investigated();
    expect(await states(action.id)).toEqual(['proposed', 'shadow']);
    expect(sent.calls).toHaveLength(0);
    expect(JSON.parse(action.paramsJson)).toMatchObject({
      transaction_id: intake.transaction_id,
      amount_minor: intake.amount_minor,
      reference: action.id,
    });
    expect((await getCaseById(db, DEMO_SCOPE, caseId))?.state).toBe('awaiting_review');
  });

  it('waits for approval, sends once signed with the action id, and resolves after confirmation', async () => {
    open();
    const { caseId, action } = await investigated();
    expect(await states(action.id)).toEqual(['proposed', 'awaiting_approval']);
    const sent = fakeFetch();
    await approveAction(executor(sent.fn), action.id, 'tunde@bank.example');
    expect(await states(action.id)).toEqual([
      'proposed',
      'awaiting_approval',
      'approved',
      'sent',
      'confirmed',
    ]);
    expect(sent.calls).toHaveLength(1);
    const call = sent.calls[0]!;
    expect(call.headers['idempotency-key']).toBe(action.id);
    expect(await verifySignature(SECRET, call.body, call.headers['x-trails-signature'])).toBe(true);
    expect(JSON.parse(call.body).data).toMatchObject({
      action_id: action.id,
      params: { reference: action.id },
    });
    const row = await getCaseById(db, DEMO_SCOPE, caseId);
    expect(row).toMatchObject({ state: 'resolved', resolvedBy: 'analyst' });

    const entries = await listCaseEntries(db, DEMO_SCOPE, caseId);
    const transitions = entries.filter((e) => e.kind === 'action_transition');
    expect(transitions).toHaveLength(5);
    expect(new Set(transitions.map((e) => e.payloadHash)).size).toBe(5);
  });

  it('holds an action for approval while the kill switch is on and refuses to send it', async () => {
    open();
    const { action } = await investigated();
    sqlite.prepare(`update workspaces set kill_switch = 1 where id = 'ws_demo'`).run();
    expect(await states(action.id)).toEqual(['proposed', 'awaiting_approval']);
    const sent = fakeFetch();
    await expect(
      approveAction(executor(sent.fn), action.id, 'tunde@bank.example'),
    ).rejects.toMatchObject({ status: 409, code: 'kill_switch' });
    expect(sent.calls).toHaveLength(0);
    expect(await states(action.id)).toEqual(['proposed', 'awaiting_approval']);

    sqlite.prepare(`update workspaces set kill_switch = 0 where id = 'ws_demo'`).run();
    await approveAction(executor(sent.fn), action.id, 'tunde@bank.example');
    expect(sent.calls).toHaveLength(1);
  });

  it('starts no investigation while the kill switch is on and leaves the case queued', async () => {
    open();
    sqlite.prepare(`update workspaces set kill_switch = 1 where id = 'ws_demo'`).run();
    const made = await createCase(
      { db, scope: DEMO_SCOPE, now: () => NOW },
      { caseType: 'payment-not-credited', intake, idempotencyKey: 'held-case' },
    );
    const m = message({ workspaceId: DEMO_SCOPE.workspaceId, caseId: made.id });
    await handleQueue(batch(INVESTIGATION_QUEUE, m), env(), deps(script(0.96)));
    expect((await getCaseById(db, DEMO_SCOPE, made.id))?.state).toBe('queued');
    expect(await getLatestInvestigationForCase(db, DEMO_SCOPE, made.id)).toBeUndefined();
  });

  it('refuses a second approval and a second action for the same case and key', async () => {
    open();
    const { caseId, action } = await investigated();
    const sent = fakeFetch();
    await approveAction(executor(sent.fn), action.id, 'tunde@bank.example');
    await expect(
      approveAction(executor(sent.fn), action.id, 'tunde@bank.example'),
    ).rejects.toMatchObject({
      status: 409,
    });
    expect(sent.calls).toHaveLength(1);

    const inv = await getLatestInvestigationForCase(db, DEMO_SCOPE, caseId);
    const row = await getCaseById(db, DEMO_SCOPE, caseId);
    const version = JSON.parse(
      (await db.query.caseTypeVersions.findFirst({
        where: (t, { eq: is }) => is(t.id, row!.caseTypeVersionId),
      }))!.definitionJson,
    );
    const again = await proposeActions(executor(), {
      caseId,
      investigationId: inv!.id,
      outcome: 'reverse_debit',
      definition: caseTypeDefinitionSchema.parse(version),
      facts: intake,
      steps: [],
      disposition: 'auto_resolve',
      evidenceValid: true,
      requiredToolRed: false,
      amountMinor: row!.amountMinor,
    });
    expect(again).toEqual([]);
    expect(await db.select().from(actions).where(eq(actions.caseId, caseId))).toHaveLength(1);
  });

  it('retries a failed delivery with the same id and sends only the one that lands', async () => {
    open();
    const { caseId, action } = await investigated();
    const sent = fakeFetch([500, new Error('reset'), 200]);
    await approveAction(executor(sent.fn), action.id, 'tunde@bank.example');
    expect(await states(action.id)).toEqual([
      'proposed',
      'awaiting_approval',
      'approved',
      'failed',
      'retrying',
      'failed',
      'retrying',
      'sent',
      'confirmed',
    ]);
    expect(new Set(sent.calls.map((c) => c.headers['idempotency-key']))).toEqual(
      new Set([action.id]),
    );
    expect((await getCaseById(db, DEMO_SCOPE, caseId))?.state).toBe('resolved');
  });

  it('gives up after the last attempt and leaves the case for review', async () => {
    open();
    const { caseId, action } = await investigated();
    await approveAction(executor(fakeFetch([503]).fn, 2), action.id, 'tunde@bank.example');
    const all = await states(action.id);
    expect(all.at(-1)).toBe('failed_final');
    expect((await getCaseById(db, DEMO_SCOPE, caseId))?.state).toBe('awaiting_review');
  });

  it('rejects an action with a reason and sends nothing', async () => {
    open();
    const { caseId, action } = await investigated();
    const sent = fakeFetch();
    await rejectAction(
      executor(sent.fn),
      action.id,
      'tunde@bank.example',
      'Customer withdrew the dispute',
    );
    expect(await states(action.id)).toEqual(['proposed', 'awaiting_approval', 'rejected']);
    expect(sent.calls).toHaveLength(0);
    expect((await getCaseById(db, DEMO_SCOPE, caseId))?.state).toBe('awaiting_review');
    await expect(approveAction(executor(), action.id, 'x@bank.example')).rejects.toMatchObject({
      status: 409,
    });
  });

  it('closes only after the confirming read agrees', async () => {
    open();
    const { caseId, action } = await investigated();
    const row = await getCaseById(db, DEMO_SCOPE, caseId);
    const version = await db.query.caseTypeVersions.findFirst({
      where: (t, { eq: is }) => is(t.id, row!.caseTypeVersionId),
    });
    const definition = caseTypeDefinitionSchema.parse(JSON.parse(version!.definitionJson));
    const external = definition.actions[0]!;
    if (external.kind !== 'external') throw new Error('expected an external action');
    external.confirm_with = {
      tool: 'get_settlement_status',
      expect: { path: 'status', eq: 'settled' },
    };
    await db
      .update(caseTypeVersions)
      .set({ definitionJson: JSON.stringify(definition) })
      .where(eq(caseTypeVersions.id, row!.caseTypeVersionId));
    await approveAction(executor(), action.id, 'tunde@bank.example');
    expect((await states(action.id)).at(-1)).toBe('sent');
    expect((await getCaseById(db, DEMO_SCOPE, caseId))?.state).toBe('awaiting_review');
    await confirmAction(executor(), action.id);
    expect((await states(action.id)).at(-1)).toBe('sent');
  });
});

describe('outbound events', () => {
  async function subscribe(events: string[]) {
    const key = await deriveWorkspaceKey(MASTER, 'ws_demo');
    const sealed = await sealSecret(key, 'whsec_hooks', secretContext('ws_demo', 'whk_hooks'));
    await db.insert(webhookEndpoints).values({
      id: 'whk_hooks',
      workspaceId: 'ws_demo',
      name: 'hooks',
      url: 'https://hooks.example/in',
      eventsJson: JSON.stringify(events),
      secretCiphertext: sealed.ciphertext,
      secretIv: sealed.iv,
      status: 'active',
      createdAt: NOW,
      updatedAt: NOW,
    });
  }

  it('signs and records each subscribed event, and skips the others', async () => {
    open();
    await subscribe(['action.approved', 'action.sent', 'case.resolved']);
    const { action } = await investigated();
    const sent = fakeFetch();
    await approveAction(executor(sent.fn), action.id, 'tunde@bank.example');
    const hooks = sent.calls.filter((c) => c.url === 'https://hooks.example/in');
    expect(hooks.map((c) => c.headers['x-trails-event'])).toEqual([
      'action.approved',
      'action.sent',
      'case.resolved',
    ]);
    for (const call of hooks) {
      expect(
        await verifySignature('whsec_hooks', call.body, call.headers['x-trails-signature']),
      ).toBe(true);
    }
    const rows = await db.select().from(webhookDeliveries);
    expect(rows.map((r) => r.status)).toEqual(['delivered', 'delivered', 'delivered']);
    expect(new Set(rows.map((r) => r.eventId)).size).toBe(3);
  });

  it('retries a failing receiver and records the failure without breaking the action', async () => {
    open();
    await subscribe(['action.sent']);
    const { action } = await investigated();
    const calls: string[] = [];
    const fetchFn = (async (url: string | URL | Request) => {
      calls.push(String(url));
      return new Response('{}', { status: String(url).includes('hooks.example') ? 500 : 200 });
    }) as typeof fetch;
    await approveAction(executor(fetchFn), action.id, 'tunde@bank.example');
    expect(calls.filter((u) => u.includes('hooks.example'))).toHaveLength(3);
    const rows = await db.select().from(webhookDeliveries);
    expect(rows[0]).toMatchObject({ status: 'failed', attempts: 3, lastStatusCode: 500 });
    expect((await states(action.id)).at(-1)).toBe('confirmed');
  });
});
