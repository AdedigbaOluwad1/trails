import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app';
import { ConfigService } from '../config/service';
import { DEMO_SCOPE } from '../db/scope';
import { getCaseById } from '../db/repos/cases';
import { getLatestInvestigationForCase } from '../db/repos/investigations';
import type { AppEnv } from '../env';
import { generateSeed, seedDatabase } from '../seed';
import { createCase } from '../services/cases';
import { getCaseTrace } from '../services/caseTrace';
import { importPack } from '../services/packs';
import { fixtureFetch } from '../test/demoFetch';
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

async function newCase(key = 'case-key-0001') {
  const queued: string[] = [];
  const created = await createCase(
    { db, scope: DEMO_SCOPE, now: () => NOW, onCreated: async (id) => void queued.push(id) },
    { caseType: 'payment-not-credited', intake, idempotencyKey: key },
  );
  return { created, queued };
}

describe('investigating a case from the queue', () => {
  it('queues once on create, not on replay, and survives a failing queue', async () => {
    const first = await newCase();
    expect(first.queued).toEqual([first.created.id]);
    const again = await newCase();
    expect(again.created.created).toBe(false);
    expect(again.queued).toEqual([]);

    const survived = await createCase(
      {
        db,
        scope: DEMO_SCOPE,
        onCreated: async () => {
          throw new Error('queue down');
        },
      },
      { caseType: 'payment-not-credited', intake, idempotencyKey: 'case-key-0002' },
    );
    expect(survived.created).toBe(true);
  });

  it('runs the pinned case type and holds the action in shadow mode', async () => {
    const { created } = await newCase();
    const m = message({ workspaceId: DEMO_SCOPE.workspaceId, caseId: created.id });
    await handleQueue(batch(INVESTIGATION_QUEUE, m), env(), deps(script(0.96)));
    expect(m.ack).toHaveBeenCalled();

    const row = await getCaseById(db, DEMO_SCOPE, created.id);
    expect(row).toMatchObject({ state: 'awaiting_review', resolvedBy: null });
    const inv = await getLatestInvestigationForCase(db, DEMO_SCOPE, created.id);
    expect(inv).toMatchObject({
      caseId: created.id,
      disputeId: null,
      status: 'completed',
      outcomeKey: 'reverse_debit',
      policyDisposition: 'auto_resolve',
      evidenceValid: true,
      caseTypeVersionId: row!.caseTypeVersionId,
    });

    const trace = await getCaseTrace(db, DEMO_SCOPE, created.id);
    expect(trace.investigation_id).toBe(inv!.id);
    expect(trace.steps.map((s) => s.kind)).toEqual([
      'system',
      'model',
      'tool_result',
      'tool_result',
      'model',
    ]);
    expect(trace.steps[2]!.tool_version_id).toMatch(/^tvr_|^[a-z]+_/);
    expect(trace.steps.map((s) => s.step_ref)).toEqual([null, null, 'S1', 'S2', null]);
    const tool = trace.steps[2]!;
    expect(tool.tool_ok).toBe(true);
    expect(tool.facts?.length).toBeGreaterThan(0);
    for (const fact of tool.facts ?? []) {
      expect(fact.documented).toBe(true);
      expect(fact.label).not.toBe(fact.path);
    }
    expect(trace.steps.every((s) => s.input === null && s.output === null)).toBe(true);
    for (const step of trace.steps) {
      expect(step.sentence.length).toBeGreaterThan(10);
      expect(step.sentence).not.toMatch(/[{}"]/);
    }
    expect(trace.steps[0]!.sentence).toBe('Started the investigation, attempt 1.');
    expect(trace.steps[1]!.sentence).toMatch(/^Decided to check /);
    expect(trace.steps[1]!.title).toBe('Decided what to check');
    expect(trace.steps[2]!.sentence).toMatch(/^(Looked up|Listed) /);
    expect(trace.steps[4]!.sentence).toMatch(/^Proposed “.+” with \d+% confidence\.$/);
    const raw = await getCaseTrace(db, DEMO_SCOPE, created.id, true);
    expect(raw.steps[2]!.output).not.toBeNull();
  });

  it('sends a low-confidence decision to review', async () => {
    const { created } = await newCase();
    await handleQueue(
      batch(
        INVESTIGATION_QUEUE,
        message({ workspaceId: DEMO_SCOPE.workspaceId, caseId: created.id }),
      ),
      env(),
      deps(script(0.5)),
    );
    expect((await getCaseById(db, DEMO_SCOPE, created.id))?.state).toBe('awaiting_review');
    const inv = await getLatestInvestigationForCase(db, DEMO_SCOPE, created.id);
    expect(inv?.policyDisposition).toBe('needs_review');
    expect(JSON.parse(inv!.policyReasonsJson!)).toContain('low_confidence');
  });

  it('keeps the version the case was created on when a new one is published', async () => {
    const { created } = await newCase();
    const before = (await getCaseById(db, DEMO_SCOPE, created.id))!.caseTypeVersionId;
    sqlite
      .prepare(`update case_types set current_version_id = null where key = 'payment-not-credited'`)
      .run();
    await handleQueue(
      batch(
        INVESTIGATION_QUEUE,
        message({ workspaceId: DEMO_SCOPE.workspaceId, caseId: created.id }),
      ),
      env(),
      deps(script(0.96)),
    );
    const inv = await getLatestInvestigationForCase(db, DEMO_SCOPE, created.id);
    expect(inv?.caseTypeVersionId).toBe(before);
  });

  it('skips a case that is already closed and retries a failure', async () => {
    const { created } = await newCase();
    const msg = () => message({ workspaceId: DEMO_SCOPE.workspaceId, caseId: created.id });
    const failing = msg();
    await handleQueue(batch(INVESTIGATION_QUEUE, failing), env(), deps([new Error('boom')]));
    expect(failing.retry).toHaveBeenCalled();
    const inv = await getLatestInvestigationForCase(db, DEMO_SCOPE, created.id);
    expect(inv?.status).toBe('failed');

    await handleQueue(batch(INVESTIGATION_QUEUE, msg()), env(), deps(script(0.96)));
    expect((await getCaseById(db, DEMO_SCOPE, created.id))?.state).toBe('awaiting_review');
    const done = msg();
    await handleQueue(batch(INVESTIGATION_QUEUE, done), env(), deps([]));
    expect(done.ack).toHaveBeenCalled();
    expect((await getLatestInvestigationForCase(db, DEMO_SCOPE, created.id))?.attempt).toBe(2);
  });

  it('fails a case whose retries are exhausted', async () => {
    const { created } = await newCase();
    const m = message({ workspaceId: DEMO_SCOPE.workspaceId, caseId: created.id });
    await handleQueue(batch(INVESTIGATION_DLQ, m), env(), deps([]));
    expect(m.ack).toHaveBeenCalled();
    expect((await getCaseById(db, DEMO_SCOPE, created.id))?.state).toBe('failed');
    expect((await getLatestInvestigationForCase(db, DEMO_SCOPE, created.id))?.status).toBe(
      'failed',
    );
  });

  it('drops a message that names both or neither id', async () => {
    const { created } = await newCase();
    const both = message({
      workspaceId: DEMO_SCOPE.workspaceId,
      caseId: created.id,
      disputeId: 'dsp_1',
    });
    const neither = message({ workspaceId: DEMO_SCOPE.workspaceId });
    await handleQueue(batch(INVESTIGATION_QUEUE, both), env(), deps([]));
    await handleQueue(batch(INVESTIGATION_QUEUE, neither), env(), deps([]));
    expect(both.ack).toHaveBeenCalled();
    expect(neither.ack).toHaveBeenCalled();
    expect((await getCaseById(db, DEMO_SCOPE, created.id))?.state).toBe('queued');
  });
});

describe('case routes', () => {
  function call(path: string, as = '830001', enqueueCase?: (id: string) => Promise<void>) {
    sqlite
      .prepare(
        `insert or ignore into staff (id, workspace_id, staff_id, name, email, role, status, created_at, last_sign_in_at) values ('usr_ct', 'ws_demo', '830001', 'Ada', 'ada@bank.example', 'admin', 'active', 1, 1)`,
      )
      .run();
    return createApp({ db, enqueueCase }).request(
      `/api/v1${path}`,
      { headers: { 'x-dev-user': as } },
      {
        AUTH_MODE: 'dev',
        CACHE: createFakeKv().kv,
        EVIDENCE: createFakeR2().bucket,
        AI_PROFILES: '[]',
      } as unknown as AppEnv,
    );
  }

  it('serves the trace for a case and 404s for an unknown one', async () => {
    const { created } = await newCase();
    await handleQueue(
      batch(
        INVESTIGATION_QUEUE,
        message({ workspaceId: DEMO_SCOPE.workspaceId, caseId: created.id }),
      ),
      env(),
      deps(script(0.96)),
    );
    const res = await call(`/cases/${created.id}/trace`);
    expect(res.status).toBe(200);
    const body = JSON.parse(await res.text());
    expect(body.case_id).toBe(created.id);
    expect(body.steps).toHaveLength(5);
    expect((await call('/cases/cas_missing/trace')).status).toBe(404);
  });
});
