import { DEMO_SCOPE } from '../db/scope';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppEnv } from '../env';
import { ConfigService } from '../config/service';
import { disputes } from '../db/schema';
import { getDisputeById } from '../db/repos/disputes';
import { getLatestInvestigation } from '../db/repos/investigations';
import { listSteps } from '../db/repos/steps';
import { verifyInvestigationChain as verifyChain } from '../ledger/investigation';
import { generateSeed, seedDatabase } from '../seed';
import type { SeedData } from '../seed/context';
import { createFakeKv, createFakeR2, createTestDb } from '../test/db';
import {
  createScriptedProvider,
  stepIdsFrom,
  textTurn,
  toolTurn,
  type ScriptEntry,
} from '../test/fakeProvider';
import { toPackDecision } from '../test/packDecision';
import { processDispute, type ProcessDeps } from './process';

const NOW = Date.UTC(2026, 9, 10, 12);

let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];
let data: SeedData;
let r2: ReturnType<typeof createFakeR2>;
let config: ConfigService;

beforeEach(async () => {
  ({ db, sqlite } = createTestDb());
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

function txnFor(type: string, reason?: string) {
  const demo = data.demoCases.find(
    (c) => c.expectedClassifiedType === type && (!reason || c.reasonCode === reason),
  )!;
  return { demo, txn: data.transactions.find((t) => t.id === demo.transactionId)! };
}

async function queueDispute(id: string, type: string, reason?: string, status = 'queued') {
  const { demo, txn } = txnFor(type, reason);
  await db.insert(disputes).values({
    id,
    transactionId: txn.id,
    customerId: txn.customerId,
    reasonCode: demo.reasonCode,
    customerNotes: demo.customerNotes,
    amountMinor: txn.amountMinor,
    status: status as 'queued',
    slaDueAt: NOW + 72 * 3_600_000,
    createdAt: NOW,
    updatedAt: NOW,
  });
  return txn;
}

function decision(stepIds: string[], overrides: Record<string, unknown> = {}) {
  return {
    classified_type: 'failed_transfer_debit',
    outcome: 'auto_resolve',
    confidence: 0.96,
    risk_level: 'low',
    fraud_suspected: false,
    recommended_action: 'reverse_debit',
    reasoning:
      'The transfer failed at settlement while the customer account was still debited and no reversal exists.',
    evidence: [
      { tool_call_id: stepIds[0] ?? 'stp_x', claim: 'A debit exists with no credit or reversal.' },
      { tool_call_id: stepIds[1] ?? 'stp_y', claim: 'The settlement failed.' },
    ],
    customer_message:
      'We found that your transfer failed after your account was debited. Our team will confirm the next step.',
    ...overrides,
  };
}

function investigateAndDecide(
  txnId: string,
  overrides: Record<string, unknown> | ((ids: string[]) => Record<string, unknown>) = {},
  extraTurns: ScriptEntry[] = [],
): ScriptEntry[] {
  return [
    toolTurn([
      { id: 'c1', name: 'get_ledger_entries', arguments: {} },
      { id: 'c2', name: 'get_settlement_status', arguments: {} },
    ]),
    ...extraTurns,
    (request) => {
      const ids = stepIdsFrom(request);
      const extra = typeof overrides === 'function' ? overrides(ids) : overrides;
      return toolTurn([
        {
          id: 'c3',
          name: 'submit_decision',
          arguments: toPackDecision(decision(ids, extra), request),
        },
      ]);
    },
  ];
}

function deps(script: ScriptEntry[], extra: Partial<ProcessDeps> = {}) {
  const scripted = createScriptedProvider(script);
  const processDeps: ProcessDeps = {
    env: { EVIDENCE: r2.bucket, AI_PROFILES: '[]' } as unknown as AppEnv,
    db,
    scope: DEMO_SCOPE,
    config,
    now: () => NOW,
    getProvider: async (name) => ({
      profile: { name, model: 'scripted-model' },
      provider: scripted.provider,
    }),
    ...extra,
  };
  return { ...scripted, processDeps };
}

function statusOf(id: string) {
  return (sqlite.prepare('select status from disputes where id = ?').get(id) as { status: string })
    .status;
}

function ledgerTypes(transactionId: string) {
  return (
    sqlite
      .prepare(
        'select entry_type as t from bank_ledger_entries where transaction_id = ? order by posted_at',
      )
      .all(transactionId) as { t: string }[]
  ).map((r) => r.t);
}

describe('clean failed transfer', () => {
  it('goes queued → investigating → resolved and reverses the debit', async () => {
    const txn = await queueDispute('dsp_1', 'failed_transfer_debit');
    const seenStatuses: string[] = [statusOf('dsp_1')];
    const script = investigateAndDecide(txn.id);
    const watching = script.map((entry) =>
      typeof entry === 'function'
        ? (request: Parameters<typeof entry>[0]) => {
            seenStatuses.push(statusOf('dsp_1'));
            return entry(request);
          }
        : entry,
    );
    const { processDeps } = deps(watching);

    const result = await processDispute(processDeps, 'dsp_1');

    expect(seenStatuses).toEqual(['queued', 'investigating']);
    expect(result.outcome).toBe('resolved');
    const dispute = (await getDisputeById(db, DEMO_SCOPE, 'dsp_1'))!;
    expect(dispute).toMatchObject({
      status: 'resolved',
      resolvedBy: 'agent',
      resolutionAction: 'reverse_debit',
      classifiedType: 'failed_transfer_debit',
    });
    expect(ledgerTypes(txn.id)).toEqual(['debit', 'reversal']);

    const investigation = (await getLatestInvestigation(db, DEMO_SCOPE, 'dsp_1'))!;
    expect(investigation).toMatchObject({
      status: 'completed',
      outcome: 'auto_resolve',
      confidence: 0.96,
      recommendedAction: 'reverse_debit',
      policyDisposition: 'auto_resolve',
      evidenceValid: true,
      profile: 'onprem',
      model: 'scripted-model',
      finishedAt: NOW,
    });
    expect(JSON.parse(investigation.policyReasonsJson!)).toEqual([]);
    const stored = JSON.parse(investigation.evidenceJson!) as { tool_call_id: string }[];
    expect(stored).toHaveLength(2);
    const stepRows = await listSteps(db, DEMO_SCOPE, investigation.id);
    const toolIds = stepRows.filter((s) => s.kind === 'tool').map((s) => s.id);
    expect(stored.every((e) => toolIds.includes(e.tool_call_id))).toBe(true);
    expect(stored.every((e) => e.tool_call_id.startsWith('lgr_'))).toBe(true);
    expect(investigation.customerMessage).toContain(
      'transfer failed after your account was debited',
    );
    expect(await verifyChain(db, DEMO_SCOPE, investigation.id)).toMatchObject({ valid: true });
    expect(r2.store.has('ws_demo/cases/dsp_1/case-file.json')).toBe(true);
    expect(JSON.parse(r2.store.get('ws_demo/cases/dsp_1/case-file.json')!).dispute.status).toBe(
      'resolved',
    );
  });

  it('resolves a clean duplicate with a refund of the later charge', async () => {
    const txn = await queueDispute('dsp_1', 'duplicate_charge');
    const { processDeps } = deps(
      investigateAndDecide(txn.id, {
        classified_type: 'duplicate_charge',
        recommended_action: 'refund_duplicate',
      }),
    );
    expect((await processDispute(processDeps, 'dsp_1')).outcome).toBe('resolved');
    expect(ledgerTypes(txn.id)).toContain('refund');
  });
});

describe('cases that need a person', () => {
  it('sends an unauthorised payment to awaiting_review without touching the ledger', async () => {
    const txn = await queueDispute('dsp_1', 'unauthorised_payment');
    const { processDeps } = deps(
      investigateAndDecide(txn.id, {
        classified_type: 'unauthorised_payment',
        outcome: 'escalate',
        confidence: 0.82,
        risk_level: 'high',
        fraud_suspected: true,
        recommended_action: 'manual_review',
      }),
    );
    const before = ledgerTypes(txn.id);
    const result = await processDispute(processDeps, 'dsp_1');

    expect(result.outcome).toBe('awaiting_review');
    expect(statusOf('dsp_1')).toBe('awaiting_review');
    expect(ledgerTypes(txn.id)).toEqual(before);
    const investigation = (await getLatestInvestigation(db, DEMO_SCOPE, 'dsp_1'))!;
    expect(investigation).toMatchObject({
      status: 'completed',
      policyDisposition: 'needs_review',
      fraudSuspected: true,
    });
    expect(JSON.parse(investigation.policyReasonsJson!)).toEqual([
      'fraud_suspected',
      'type_not_auto_eligible',
    ]);
    expect((await getDisputeById(db, DEMO_SCOPE, 'dsp_1'))!.classifiedType).toBe(
      'unauthorised_payment',
    );
  });

  it('does not auto-resolve when the cited evidence does not exist', async () => {
    const txn = await queueDispute('dsp_1', 'failed_transfer_debit');
    const { processDeps } = deps(
      investigateAndDecide(txn.id, () => ({
        evidence: [
          { tool_call_id: 'stp_invented_1', claim: 'Made up.' },
          { tool_call_id: 'stp_invented_2', claim: 'Also made up.' },
        ],
      })),
    );
    expect((await processDispute(processDeps, 'dsp_1')).outcome).toBe('awaiting_review');
    const investigation = (await getLatestInvestigation(db, DEMO_SCOPE, 'dsp_1'))!;
    expect(investigation.evidenceValid).toBe(false);
    expect(JSON.parse(investigation.policyReasonsJson!)).toContain('evidence_validation_failed');
    expect(ledgerTypes(txnFor('failed_transfer_debit').txn.id)).toEqual(['debit']);
  });

  it('keeps cases above the value cap for review even at full confidence', async () => {
    const { demo, txn } = txnFor('failed_transfer_debit');
    expect(demo.expectedDisposition).toBe('auto_resolve');
    await queueDispute('dsp_1', 'failed_transfer_debit');
    await config.update({ 'policy.value_cap_minor': txn.amountMinor - 1 }, 'test');
    const { processDeps } = deps(investigateAndDecide(txn.id, { confidence: 1 }));
    expect((await processDispute(processDeps, 'dsp_1')).outcome).toBe('awaiting_review');
    expect(
      JSON.parse((await getLatestInvestigation(db, DEMO_SCOPE, 'dsp_1'))!.policyReasonsJson!),
    ).toEqual(['above_value_cap']);
  });

  it('holds back everything in recommend_only mode', async () => {
    const txn = await queueDispute('dsp_1', 'failed_transfer_debit');
    await config.update({ 'policy.execution_mode': 'recommend_only' }, 'test');
    const { processDeps } = deps(investigateAndDecide(txn.id));
    expect((await processDispute(processDeps, 'dsp_1')).outcome).toBe('awaiting_review');
    expect(
      JSON.parse((await getLatestInvestigation(db, DEMO_SCOPE, 'dsp_1'))!.policyReasonsJson!),
    ).toEqual(['recommend_only_mode']);
    expect(ledgerTypes(txn.id)).toEqual(['debit']);
  });

  it('routes a fallback decision to review', async () => {
    await queueDispute('dsp_1', 'failed_transfer_debit');
    await config.update({ 'agent.max_steps': 1 }, 'test');
    const { processDeps } = deps([
      toolTurn([{ name: 'get_transaction', arguments: {} }]),
      textTurn('I cannot decide.'),
    ]);
    expect((await processDispute(processDeps, 'dsp_1')).outcome).toBe('awaiting_review');
    const investigation = (await getLatestInvestigation(db, DEMO_SCOPE, 'dsp_1'))!;
    expect(investigation).toMatchObject({ outcome: 'escalate', confidence: 0 });
    expect(JSON.parse(investigation.policyReasonsJson!)).toEqual([
      'low_confidence',
      'evidence_validation_failed',
      'type_not_auto_eligible',
    ]);
  });

  it('falls back to review when the fix cannot be applied, and says why', async () => {
    const { txn } = txnFor('legitimate_transaction', 'duplicate');
    await queueDispute('dsp_1', 'legitimate_transaction', 'duplicate');
    const { processDeps } = deps(
      investigateAndDecide(txn.id, {
        classified_type: 'duplicate_charge',
        recommended_action: 'refund_duplicate',
      }),
    );
    const before = ledgerTypes(txn.id);
    const result = await processDispute(processDeps, 'dsp_1');

    expect(result.outcome).toBe('awaiting_review');
    expect(statusOf('dsp_1')).toBe('awaiting_review');
    expect(ledgerTypes(txn.id)).toEqual(before);
    const investigation = (await getLatestInvestigation(db, DEMO_SCOPE, 'dsp_1'))!;
    expect(investigation.policyDisposition).toBe('needs_review');
    expect(JSON.parse(investigation.policyReasonsJson!)).toEqual(['execution_blocked']);
    const steps = await listSteps(db, DEMO_SCOPE, investigation.id);
    expect(JSON.parse(steps.at(-1)!.inputJson)).toMatchObject({
      event: 'execution_blocked',
      code: 'no_duplicate_pair',
    });
    expect(await verifyChain(db, DEMO_SCOPE, investigation.id)).toMatchObject({ valid: true });
    expect(investigation.stepsCount).toBe(steps.at(-1)!.seq);
  });
});

describe('profile selection', () => {
  it('uses the active profile from configuration', async () => {
    const txn = await queueDispute('dsp_1', 'failed_transfer_debit');
    await config.update({}, 'test');
    const getProvider = vi.fn(async (name: string) => ({
      profile: { name, model: 'm' },
      provider: createScriptedProvider(investigateAndDecide(txn.id)).provider,
    }));
    const { processDeps } = deps([], { getProvider });
    await processDispute(processDeps, 'dsp_1');
    expect(getProvider).toHaveBeenCalledWith('onprem');
  });
});

describe('idempotence and safety', () => {
  it('does nothing for a dispute that is already resolved', async () => {
    const txn = await queueDispute('dsp_1', 'failed_transfer_debit');
    const first = deps(investigateAndDecide(txn.id));
    await processDispute(first.processDeps, 'dsp_1');
    const calls = first.requests.length;
    const entries = ledgerTypes(txn.id);

    const second = deps([new Error('must not be called')]);
    expect(await processDispute(second.processDeps, 'dsp_1')).toEqual({
      outcome: 'skipped',
      reason: 'not_open',
    });
    expect(second.requests).toHaveLength(0);
    expect(first.requests).toHaveLength(calls);
    expect(ledgerTypes(txn.id)).toEqual(entries);
    expect(statusOf('dsp_1')).toBe('resolved');
  });

  it.each(['awaiting_review', 'escalated', 'rejected', 'failed'])(
    'skips a dispute in status %s',
    async (status) => {
      await queueDispute('dsp_1', 'failed_transfer_debit', undefined, status);
      const { processDeps, requests } = deps([new Error('must not be called')]);
      expect(await processDispute(processDeps, 'dsp_1')).toMatchObject({ outcome: 'skipped' });
      expect(requests).toHaveLength(0);
      expect(statusOf('dsp_1')).toBe(status);
    },
  );

  it('skips unknown disputes', async () => {
    const { processDeps } = deps([]);
    expect(await processDispute(processDeps, 'dsp_none')).toEqual({
      outcome: 'skipped',
      reason: 'not_found',
    });
  });

  it('can pick up a dispute left in investigating by a crashed attempt', async () => {
    const txn = await queueDispute('dsp_1', 'failed_transfer_debit', undefined, 'investigating');
    const { processDeps } = deps(investigateAndDecide(txn.id));
    expect((await processDispute(processDeps, 'dsp_1')).outcome).toBe('resolved');
  });
});

describe('failures', () => {
  it('throws on provider errors, leaves the dispute investigating and the investigation failed', async () => {
    const txn = await queueDispute('dsp_1', 'failed_transfer_debit');
    const failure = new Error('provider down');
    const { processDeps } = deps([toolTurn([{ name: 'get_transaction', arguments: {} }]), failure]);
    await expect(processDispute(processDeps, 'dsp_1')).rejects.toBe(failure);
    expect(statusOf('dsp_1')).toBe('investigating');
    const investigation = (await getLatestInvestigation(db, DEMO_SCOPE, 'dsp_1'))!;
    expect(investigation).toMatchObject({ status: 'failed', error: 'Investigation failed' });
    expect(ledgerTypes(txn.id)).toEqual(['debit']);
  });

  it('a retry starts a new attempt with its own chain', async () => {
    const txn = await queueDispute('dsp_1', 'failed_transfer_debit');
    const failing = deps([new Error('boom')]);
    await expect(processDispute(failing.processDeps, 'dsp_1')).rejects.toThrow();
    const retry = deps(investigateAndDecide(txn.id));
    expect((await processDispute(retry.processDeps, 'dsp_1')).outcome).toBe('resolved');
    const latest = (await getLatestInvestigation(db, DEMO_SCOPE, 'dsp_1'))!;
    expect(latest.attempt).toBe(2);
    expect(await verifyChain(db, DEMO_SCOPE, latest.id)).toMatchObject({ valid: true });
  });

  it('keeps the resolution when the case file cannot be written', async () => {
    const txn = await queueDispute('dsp_1', 'failed_transfer_debit');
    const brokenBucket = {
      put: async () => {
        throw new Error('R2 unavailable');
      },
    } as unknown as R2Bucket;
    const { processDeps } = deps(investigateAndDecide(txn.id), {
      env: { EVIDENCE: brokenBucket, AI_PROFILES: '[]' } as unknown as AppEnv,
    });
    expect((await processDispute(processDeps, 'dsp_1')).outcome).toBe('resolved');
    expect(statusOf('dsp_1')).toBe('resolved');
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('case_file_write_failed'));
  });

  it('never logs prompts, tool output or customer notes', async () => {
    const txn = await queueDispute('dsp_1', 'unauthorised_payment');
    const { processDeps } = deps(investigateAndDecide(txn.id));
    await processDispute(processDeps, 'dsp_1');
    const logged = [...vi.mocked(console.log).mock.calls, ...vi.mocked(console.error).mock.calls]
      .flat()
      .join('\n');
    const notes = txnFor('unauthorised_payment').demo.customerNotes!;
    expect(logged).not.toContain(notes);
    expect(logged).not.toContain('customer_message');
    expect(logged).toContain('investigation_finished');
  });
});
