import { DEMO_SCOPE } from '../db/scope';
import { beforeEach, describe, expect, it } from 'vitest';
import { runAtomically } from '../db/batch';
import { analystActions, customers, disputes, bankLedgerEntries } from '../db/schema';
import { getDisputeById } from '../db/repos/disputes';
import { listLedgerEntries } from '../db/repos/transactions';
import { generateSeed, seedDatabase } from '../seed';
import type { SeedData } from '../seed/context';
import { createFakeR2, createTestDb } from '../test/db';
import { appendStep } from '../ledger/writer';
import { caseFileKey, writeCaseFile } from './caseFile';
import { ExecutionError, executeResolution } from './executor';

const NOW = Date.UTC(2026, 9, 10, 12);
const LATER = NOW + 5 * 60_000;

let db: ReturnType<typeof createTestDb>['db'];
let sqlite: ReturnType<typeof createTestDb>['sqlite'];
let data: SeedData;

async function openDispute(id: string, transactionId: string) {
  const txn = data.transactions.find((t) => t.id === transactionId)!;
  await db.insert(disputes).values({
    id,
    transactionId,
    customerId: txn.customerId,
    reasonCode: 'other',
    amountMinor: txn.amountMinor,
    status: 'awaiting_review',
    slaDueAt: NOW + 72 * 3_600_000,
    createdAt: NOW,
    updatedAt: NOW,
  });
  return txn;
}

function caseOf(type: string, reason?: string) {
  const demo = data.demoCases.find(
    (c) => c.expectedClassifiedType === type && (!reason || c.reasonCode === reason),
  )!;
  return data.transactions.find((t) => t.id === demo.transactionId)!;
}

function counts() {
  const one = (sql: string) => (sqlite.prepare(sql).get() as { n: number }).n;
  return {
    entries: one('select count(*) as n from bank_ledger_entries'),
    reversed: one(`select count(*) as n from transactions where status = 'reversed'`),
  };
}

beforeEach(async () => {
  ({ db, sqlite } = createTestDb());
  data = generateSeed({ seed: 1, now: NOW });
  await seedDatabase(db, { seed: 1, now: NOW });
});

describe('reverse_debit', () => {
  it('adds a reversal for the full amount, marks the transaction reversed and resolves the dispute', async () => {
    const txn = caseOf('failed_transfer_debit');
    await openDispute('dsp_1', txn.id);
    const before = counts();

    const result = await executeResolution({
      db,
      scope: DEMO_SCOPE,
      disputeId: 'dsp_1',
      action: 'reverse_debit',
      actor: 'agent',
      now: LATER,
    });

    expect(result).toMatchObject({
      applied: true,
      status: 'resolved',
      action: 'reverse_debit',
      transactionId: txn.id,
      skipped: null,
    });
    const entries = await listLedgerEntries(db, txn.id);
    const reversal = entries.find((e) => e.entryType === 'reversal')!;
    const debit = entries.find((e) => e.entryType === 'debit')!;
    expect(reversal).toMatchObject({
      amountMinor: txn.amountMinor,
      accountRef: debit.accountRef,
      postedAt: LATER,
    });
    expect(reversal.memo).toContain(txn.reference);
    expect(reversal.accountRef).toMatch(/^\*{4}\d{4}$/);
    expect(counts()).toEqual({ entries: before.entries + 1, reversed: before.reversed + 1 });
    expect(await getDisputeById(db, DEMO_SCOPE, 'dsp_1')).toMatchObject({
      status: 'resolved',
      resolutionAction: 'reverse_debit',
      resolvedBy: 'agent',
      resolvedAt: LATER,
      updatedAt: LATER,
    });
  });
});

describe('refund_duplicate', () => {
  it('refunds the later transaction of the pair when the later one is disputed', async () => {
    const later = caseOf('duplicate_charge');
    await openDispute('dsp_1', later.id);
    const result = await executeResolution({
      db,
      scope: DEMO_SCOPE,
      disputeId: 'dsp_1',
      action: 'refund_duplicate',
      actor: 'agent',
      now: LATER,
    });
    expect(result).toMatchObject({ applied: true, status: 'resolved', transactionId: later.id });
    const entries = await listLedgerEntries(db, later.id);
    expect(entries.find((e) => e.entryType === 'refund')).toMatchObject({
      amountMinor: later.amountMinor,
    });
  });

  it('still refunds the later transaction when the earlier one is the one disputed', async () => {
    const later = caseOf('duplicate_charge');
    const earlier = data.transactions.find(
      (t) =>
        t.customerId === later.customerId &&
        t.merchantId === later.merchantId &&
        t.amountMinor === later.amountMinor &&
        t.createdAt < later.createdAt,
    )!;
    await openDispute('dsp_1', earlier.id);
    const result = await executeResolution({
      db,
      scope: DEMO_SCOPE,
      disputeId: 'dsp_1',
      action: 'refund_duplicate',
      actor: 'analyst',
      now: LATER,
    });
    expect(result.transactionId).toBe(later.id);
    expect((await listLedgerEntries(db, earlier.id)).some((e) => e.entryType === 'refund')).toBe(
      false,
    );
    expect(await getDisputeById(db, DEMO_SCOPE, 'dsp_1')).toMatchObject({ resolvedBy: 'analyst' });
  });

  it('refuses when no duplicate pair exists and writes nothing', async () => {
    const lonely = caseOf('failed_transfer_debit');
    const single = data.transactions.find(
      (t) => t.merchantId !== null && t.customerId === lonely.customerId,
    )!;
    await openDispute('dsp_1', single.id);
    const before = counts();
    const promise = executeResolution({
      db,
      scope: DEMO_SCOPE,
      disputeId: 'dsp_1',
      action: 'refund_duplicate',
      actor: 'analyst',
      duplicateWindowMinutes: 1,
    });
    await expect(promise).rejects.toBeInstanceOf(ExecutionError);
    await expect(promise).rejects.toMatchObject({ code: 'no_duplicate_pair' });
    expect(counts()).toEqual(before);
    expect((await getDisputeById(db, DEMO_SCOPE, 'dsp_1'))!.status).toBe('awaiting_review');
  });

  it('does not match a pair that is outside the window', async () => {
    const ambiguous = caseOf('legitimate_transaction', 'duplicate');
    await openDispute('dsp_1', ambiguous.id);
    await expect(
      executeResolution({
        db,
        scope: DEMO_SCOPE,
        disputeId: 'dsp_1',
        action: 'refund_duplicate',
        actor: 'agent',
      }),
    ).rejects.toMatchObject({ code: 'no_duplicate_pair' });
  });
});

describe('none', () => {
  it('rejects the dispute without touching the ledger', async () => {
    const txn = caseOf('legitimate_transaction', 'unauthorised');
    await openDispute('dsp_1', txn.id);
    const before = counts();
    const result = await executeResolution({
      db,
      scope: DEMO_SCOPE,
      disputeId: 'dsp_1',
      action: 'none',
      actor: 'analyst',
      now: LATER,
    });
    expect(result).toMatchObject({
      applied: true,
      status: 'rejected',
      transactionId: null,
      ledgerEntryId: null,
    });
    expect(counts()).toEqual(before);
    expect(await getDisputeById(db, DEMO_SCOPE, 'dsp_1')).toMatchObject({
      status: 'rejected',
      resolutionAction: 'none',
      resolvedBy: 'analyst',
    });
  });
});

describe('idempotency', () => {
  it('does nothing when the dispute is already final', async () => {
    const txn = caseOf('failed_transfer_debit');
    await openDispute('dsp_1', txn.id);
    await executeResolution({
      db,
      scope: DEMO_SCOPE,
      disputeId: 'dsp_1',
      action: 'reverse_debit',
      actor: 'agent',
      now: NOW,
    });
    const after = counts();

    const again = await executeResolution({
      db,
      scope: DEMO_SCOPE,
      disputeId: 'dsp_1',
      action: 'reverse_debit',
      actor: 'agent',
      now: LATER,
    });
    expect(again).toMatchObject({ applied: false, status: 'resolved', skipped: 'already_final' });
    expect(counts()).toEqual(after);
    expect((await getDisputeById(db, DEMO_SCOPE, 'dsp_1'))!.resolvedAt).toBe(NOW);
  });

  it('skips the insert but still finalises when the entry already exists', async () => {
    const txn = caseOf('failed_transfer_debit');
    await openDispute('dsp_1', txn.id);
    await db.insert(bankLedgerEntries).values({
      id: 'led_existing',
      transactionId: txn.id,
      entryType: 'reversal',
      accountRef: '****1111',
      amountMinor: txn.amountMinor,
      memo: 'earlier reversal',
      postedAt: NOW,
    });
    const before = counts();
    const result = await executeResolution({
      db,
      scope: DEMO_SCOPE,
      disputeId: 'dsp_1',
      action: 'reverse_debit',
      actor: 'agent',
      now: LATER,
    });
    expect(result).toMatchObject({
      applied: true,
      skipped: 'entry_exists',
      ledgerEntryId: 'led_existing',
    });
    expect(counts().entries).toBe(before.entries);
    expect((await getDisputeById(db, DEMO_SCOPE, 'dsp_1'))!.status).toBe('resolved');
  });

  it('never creates two reversals even for two different disputes on one transaction', async () => {
    const txn = caseOf('failed_transfer_debit');
    await openDispute('dsp_1', txn.id);
    await executeResolution({
      db,
      scope: DEMO_SCOPE,
      disputeId: 'dsp_1',
      action: 'reverse_debit',
      actor: 'agent',
    });
    await openDispute('dsp_2', txn.id);
    await executeResolution({
      db,
      scope: DEMO_SCOPE,
      disputeId: 'dsp_2',
      action: 'reverse_debit',
      actor: 'analyst',
    });
    const reversals = (await listLedgerEntries(db, txn.id)).filter(
      (e) => e.entryType === 'reversal',
    );
    expect(reversals).toHaveLength(1);
  });
});

describe('failures', () => {
  it('throws for an unknown dispute', async () => {
    await expect(
      executeResolution({
        db,
        scope: DEMO_SCOPE,
        disputeId: 'dsp_none',
        action: 'none',
        actor: 'agent',
      }),
    ).rejects.toMatchObject({ code: 'dispute_not_found' });
  });

  it('leaves no partial writes when the last statement of the batch fails', async () => {
    const txn = caseOf('failed_transfer_debit');
    await openDispute('dsp_1', txn.id);
    sqlite.exec(
      `create trigger block_dispute_update before update on disputes begin select raise(abort, 'boom'); end;`,
    );
    const before = counts();
    await expect(
      executeResolution({
        db,
        scope: DEMO_SCOPE,
        disputeId: 'dsp_1',
        action: 'reverse_debit',
        actor: 'agent',
      }),
    ).rejects.toThrow();
    expect(counts()).toEqual(before);
    expect((await getDisputeById(db, DEMO_SCOPE, 'dsp_1'))!.status).toBe('awaiting_review');
  });
});

describe('runAtomically', () => {
  it('rolls back earlier statements when a later one fails', async () => {
    const insert = (id: string, name: string) =>
      db.insert(customers).values({
        id,
        fullName: name,
        phoneMasked: '****0000',
        segment: 'retail',
        accountAgeDays: 1,
        riskProfile: 'low',
        homeCity: 'Lagos',
        createdAt: NOW,
      });
    const before = (sqlite.prepare('select count(*) as n from customers').get() as { n: number }).n;
    await expect(
      runAtomically(db, [insert('cus_new_1', 'A'), insert('cus_new_1', 'B')]),
    ).rejects.toThrow();
    expect((sqlite.prepare('select count(*) as n from customers').get() as { n: number }).n).toBe(
      before,
    );
    await runAtomically(db, [insert('cus_new_2', 'C'), insert('cus_new_3', 'D')]);
    expect((sqlite.prepare('select count(*) as n from customers').get() as { n: number }).n).toBe(
      before + 2,
    );
  });
});

describe('case file snapshot', () => {
  it('writes every section of the case to R2 under cases/{id}/case-file.json', async () => {
    const txn = caseOf('failed_transfer_debit');
    await openDispute('dsp_1', txn.id);
    const { addInvestigation } = await import('../test/fixtures');
    addInvestigation(db, 'inv_1', 'dsp_1', { status: 'completed', finishedAt: NOW });
    await appendStep(db, DEMO_SCOPE, {
      investigationId: 'inv_1',
      kind: 'tool',
      toolName: 'get_transaction',
      input: { transaction_id: txn.id },
      output: { ok: true, data: {} },
    });
    await db.insert(analystActions).values({
      id: 'act_1',
      disputeId: 'dsp_1',
      actorEmail: 'a@b.c',
      action: 'approve',
      createdAt: NOW,
    });

    const r2 = createFakeR2();
    expect(caseFileKey(DEMO_SCOPE, 'dsp_1')).toBe('ws_demo/cases/dsp_1/case-file.json');
    expect(await writeCaseFile(r2.bucket, db, DEMO_SCOPE, 'dsp_1', { now: LATER })).toBe(true);

    const stored = JSON.parse(r2.store.get('ws_demo/cases/dsp_1/case-file.json')!);
    expect(Object.keys(stored).sort()).toEqual([
      'analyst_actions',
      'chain_verification',
      'customer',
      'dispute',
      'generated_at',
      'investigation',
      'steps',
      'transaction',
    ]);
    expect(stored.generated_at).toBe(LATER);
    expect(stored.dispute.id).toBe('dsp_1');
    expect(stored.transaction.id).toBe(txn.id);
    expect(stored.customer.id).toBe(txn.customerId);
    expect(stored.investigation.id).toBe('inv_1');
    expect(stored.steps).toHaveLength(1);
    expect(stored.analyst_actions).toHaveLength(1);
    expect(stored.chain_verification).toEqual({ valid: true, checked: 1 });
  });

  it('returns false and writes nothing for an unknown dispute', async () => {
    const r2 = createFakeR2();
    expect(await writeCaseFile(r2.bucket, db, DEMO_SCOPE, 'dsp_none')).toBe(false);
    expect(r2.store.size).toBe(0);
  });

  it('is rewritten with the latest state on every call', async () => {
    const txn = caseOf('failed_transfer_debit');
    await openDispute('dsp_1', txn.id);
    const r2 = createFakeR2();
    await writeCaseFile(r2.bucket, db, DEMO_SCOPE, 'dsp_1', { now: NOW });
    expect(JSON.parse(r2.store.get('ws_demo/cases/dsp_1/case-file.json')!).dispute.status).toBe(
      'awaiting_review',
    );
    await executeResolution({
      db,
      scope: DEMO_SCOPE,
      disputeId: 'dsp_1',
      action: 'reverse_debit',
      actor: 'agent',
    });
    await writeCaseFile(r2.bucket, db, DEMO_SCOPE, 'dsp_1', { now: LATER });
    expect(JSON.parse(r2.store.get('ws_demo/cases/dsp_1/case-file.json')!).dispute.status).toBe(
      'resolved',
    );
  });
});
