import { DEMO_SCOPE } from '../scope';
import { beforeEach, describe, expect, it } from 'vitest';
import { newId } from '../ids';
import { createTestDb } from '../../test/db';
import { addDispute, addInvestigation, addTransaction, seedBase, T0 } from '../../test/fixtures';
import { demoCases } from '../schema';
import { insertAction, listActionsForDispute } from './actions';
import { listDemoCases, listUnconsumedDemoCases, markDemoCaseConsumed } from './demoCases';
import {
  findOpenDisputeForTransaction,
  getDisputeById,
  listDisputes,
  updateDispute,
} from './disputes';
import { getLatestInvestigation, nextAttempt, updateInvestigation } from './investigations';
import {
  countByClassifiedType,
  countDisputesByStatus,
  countSla,
  throughputByHour,
} from './metrics';
import { getLastStep, insertStep, listSteps } from './steps';
import { findSimilarTransactions, getTransactionByReference } from './transactions';

let db: ReturnType<typeof createTestDb>['db'];

beforeEach(() => {
  ({ db } = createTestDb());
  seedBase(db);
});

describe('ids', () => {
  it('prefixes ULID-style ids that sort by time', () => {
    const a = newId('dsp_', T0);
    const b = newId('dsp_', T0 + 1000);
    expect(a).toMatch(/^dsp_[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(a < b).toBe(true);
  });
});

describe('disputes repo', () => {
  beforeEach(() => {
    addTransaction(db, 'txn_1');
    addTransaction(db, 'txn_2', { amountMinor: 900_000 });
    addTransaction(db, 'txn_3', { amountMinor: 100_000 });
    addDispute(db, 'dsp_1', 'txn_1', { createdAt: T0 + 1, amountMinor: 250_000 });
    addDispute(db, 'dsp_2', 'txn_2', {
      createdAt: T0 + 2,
      amountMinor: 900_000,
      status: 'awaiting_review',
      classifiedType: 'unauthorised_payment',
    });
    addDispute(db, 'dsp_3', 'txn_3', {
      createdAt: T0 + 3,
      amountMinor: 100_000,
      status: 'resolved',
      classifiedType: 'duplicate_charge',
    });
    addInvestigation(db, 'inv_2a', 'dsp_2', { attempt: 1, confidence: 0.2 });
    addInvestigation(db, 'inv_2b', 'dsp_2', { attempt: 2, confidence: 0.7, fraudSuspected: true });
    addInvestigation(db, 'inv_3', 'dsp_3', { confidence: 0.95, policyDisposition: 'auto_resolve' });
  });

  it('filters by status and type', async () => {
    const byStatus = await listDisputes(db, DEMO_SCOPE, { status: ['queued', 'resolved'] });
    expect(byStatus.items.map((d) => d.id).sort()).toEqual(['dsp_1', 'dsp_3']);
    const byType = await listDisputes(db, DEMO_SCOPE, { type: ['unauthorised_payment'] });
    expect(byType.items.map((d) => d.id)).toEqual(['dsp_2']);
    expect(byType.total).toBe(1);
  });

  it('searches by dispute id, transaction reference and customer name', async () => {
    expect((await listDisputes(db, DEMO_SCOPE, { q: 'dsp_2' })).items.map((d) => d.id)).toEqual([
      'dsp_2',
    ]);
    expect((await listDisputes(db, DEMO_SCOPE, { q: 'ref_txn_3' })).items.map((d) => d.id)).toEqual(
      ['dsp_3'],
    );
    expect((await listDisputes(db, DEMO_SCOPE, { q: 'obi' })).total).toBe(3);
    expect((await listDisputes(db, DEMO_SCOPE, { q: '100%' })).total).toBe(0);
  });

  it('sorts by every allowed field in both directions', async () => {
    const ids = async (sort: Parameters<typeof listDisputes>[2] & object) =>
      (await listDisputes(db, DEMO_SCOPE, sort)).items.map((d) => d.id);
    expect(await ids({ sort: 'created_at', order: 'desc' })).toEqual(['dsp_3', 'dsp_2', 'dsp_1']);
    expect(await ids({ sort: 'created_at', order: 'asc' })).toEqual(['dsp_1', 'dsp_2', 'dsp_3']);
    expect(await ids({ sort: 'amount_minor', order: 'desc' })).toEqual(['dsp_2', 'dsp_1', 'dsp_3']);
    expect(await ids({ sort: 'amount_minor', order: 'asc' })).toEqual(['dsp_3', 'dsp_1', 'dsp_2']);
    expect(await ids({ sort: 'confidence', order: 'desc' })).toEqual(['dsp_3', 'dsp_2', 'dsp_1']);
    expect(await ids({ sort: 'confidence', order: 'asc' })).toEqual(['dsp_2', 'dsp_3', 'dsp_1']);
    expect((await ids({ sort: 'sla_due_at', order: 'asc' })).length).toBe(3);
  });

  it('joins only the latest investigation', async () => {
    const { items } = await listDisputes(db, DEMO_SCOPE, { q: 'dsp_2' });
    expect(items[0]).toMatchObject({ confidence: 0.7, fraudSuspected: true });
  });

  it('paginates and clamps page size', async () => {
    const page2 = await listDisputes(db, DEMO_SCOPE, { pageSize: 2, page: 2, order: 'asc' });
    expect(page2.items.map((d) => d.id)).toEqual(['dsp_3']);
    expect(page2.total).toBe(3);
    expect((await listDisputes(db, DEMO_SCOPE, { pageSize: 500 })).pageSize).toBe(100);
    expect((await listDisputes(db, DEMO_SCOPE, { page: -4 })).page).toBe(1);
  });

  it('finds open disputes per transaction and updates status', async () => {
    expect((await findOpenDisputeForTransaction(db, DEMO_SCOPE, 'txn_1'))?.id).toBe('dsp_1');
    expect(await findOpenDisputeForTransaction(db, DEMO_SCOPE, 'txn_3')).toBeUndefined();
    await updateDispute(db, DEMO_SCOPE, 'dsp_1', { status: 'investigating' }, T0 + 50);
    expect(await getDisputeById(db, DEMO_SCOPE, 'dsp_1')).toMatchObject({
      status: 'investigating',
      updatedAt: T0 + 50,
    });
  });
});

describe('investigations and steps repos', () => {
  beforeEach(() => {
    addTransaction(db, 'txn_1');
    addDispute(db, 'dsp_1', 'txn_1');
  });

  it('tracks attempts and patches investigations', async () => {
    expect(await nextAttempt(db, DEMO_SCOPE, 'dsp_1')).toBe(1);
    addInvestigation(db, 'inv_1', 'dsp_1');
    expect(await nextAttempt(db, DEMO_SCOPE, 'dsp_1')).toBe(2);
    await updateInvestigation(db, DEMO_SCOPE, 'inv_1', {
      status: 'completed',
      finishedAt: T0 + 10,
    });
    expect(await getLatestInvestigation(db, DEMO_SCOPE, 'dsp_1')).toMatchObject({
      status: 'completed',
    });
  });

  it('reads steps incrementally after a sequence number', async () => {
    addInvestigation(db, 'inv_1', 'dsp_1');
    for (const seq of [1, 2, 3]) {
      await insertStep(db, DEMO_SCOPE, {
        id: `stp_${seq}`,
        investigationId: 'inv_1',
        seq,
        kind: 'system',
        inputJson: '{}',
        outputJson: '{}',
        prevHash: 'p',
        hash: `h${seq}`,
        createdAt: T0 + seq,
      });
    }
    expect((await listSteps(db, DEMO_SCOPE, 'inv_1')).map((s) => s.seq)).toEqual([1, 2, 3]);
    expect((await listSteps(db, DEMO_SCOPE, 'inv_1', 2)).map((s) => s.seq)).toEqual([3]);
    expect((await getLastStep(db, DEMO_SCOPE, 'inv_1'))?.hash).toBe('h3');
  });
});

describe('actions, demo cases and transactions repos', () => {
  beforeEach(() => {
    addTransaction(db, 'txn_1');
    addDispute(db, 'dsp_1', 'txn_1');
  });

  it('records and lists analyst actions in order', async () => {
    await insertAction(db, DEMO_SCOPE, {
      id: 'act_2',
      disputeId: 'dsp_1',
      actorEmail: 'a@b.c',
      action: 'approve',
      createdAt: T0 + 2,
    });
    await insertAction(db, DEMO_SCOPE, {
      id: 'act_1',
      disputeId: 'dsp_1',
      actorEmail: 'a@b.c',
      action: 'escalate',
      reason: 'looks odd',
      createdAt: T0 + 1,
    });
    expect((await listActionsForDispute(db, DEMO_SCOPE, 'dsp_1')).map((a) => a.id)).toEqual([
      'act_1',
      'act_2',
    ]);
  });

  it('lists unconsumed demo cases and marks them consumed', async () => {
    await db.insert(demoCases).values([
      {
        id: 'dmo_1',
        transactionId: 'txn_1',
        reasonCode: 'duplicate',
        expectedClassifiedType: 'duplicate_charge',
        expectedDisposition: 'auto_resolve',
      },
      {
        id: 'dmo_2',
        transactionId: 'txn_1',
        reasonCode: 'unauthorised',
        expectedClassifiedType: 'unauthorised_payment',
        expectedDisposition: 'needs_review',
      },
    ]);
    await markDemoCaseConsumed(db, DEMO_SCOPE, 'dmo_1', 'dsp_1');
    expect((await listUnconsumedDemoCases(db, DEMO_SCOPE)).map((c) => c.id)).toEqual(['dmo_2']);
    expect(await listUnconsumedDemoCases(db, DEMO_SCOPE, { types: ['duplicate_charge'] })).toEqual(
      [],
    );
    expect(await listDemoCases(db, DEMO_SCOPE)).toHaveLength(2);
  });

  it('finds similar transactions inside the window only', async () => {
    addTransaction(db, 'txn_dup', { createdAt: T0 + 60_000 });
    addTransaction(db, 'txn_far', { createdAt: T0 + 3_600_000 });
    const found = await findSimilarTransactions(db, {
      merchantId: 'mer_1',
      amountMinor: 250_000,
      customerId: 'cus_1',
      around: T0,
      windowMs: 600_000,
      excludeId: 'txn_1',
    });
    expect(found.map((t) => t.id)).toEqual(['txn_dup']);
    expect((await getTransactionByReference(db, 'ref_txn_1'))?.id).toBe('txn_1');
  });
});

describe('metrics repo', () => {
  it('aggregates status counts, types, SLA and throughput', async () => {
    const hour = 3_600_000;
    const now = 100 * hour;
    addTransaction(db, 'txn_1');
    addTransaction(db, 'txn_2');
    addTransaction(db, 'txn_3');
    addDispute(db, 'dsp_1', 'txn_1', {
      slaDueAt: now + 2 * hour,
      classifiedType: 'duplicate_charge',
    });
    addDispute(db, 'dsp_2', 'txn_2', { slaDueAt: now - hour, status: 'awaiting_review' });
    addDispute(db, 'dsp_3', 'txn_3', { slaDueAt: now - hour, status: 'resolved' });
    addInvestigation(db, 'inv_1', 'dsp_1', { startedAt: now - hour, finishedAt: now - hour + 500 });

    const statuses = Object.fromEntries(
      (await countDisputesByStatus(db, DEMO_SCOPE)).map((r) => [r.status, r.count]),
    );
    expect(statuses).toEqual({ queued: 1, awaiting_review: 1, resolved: 1 });
    expect(await countSla(db, DEMO_SCOPE, now)).toEqual({ atRisk: 1, breached: 1 });
    expect(await countByClassifiedType(db, DEMO_SCOPE)).toEqual([
      { type: 'duplicate_charge', count: 1 },
    ]);
    expect(await throughputByHour(db, DEMO_SCOPE, now - 24 * hour)).toEqual([
      { hourBucket: 99, count: 1 },
    ]);
  });
});
