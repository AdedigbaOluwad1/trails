import { eq } from 'drizzle-orm';
import type { DisputeStatus, ResolutionAction, Resolver } from '@trails/shared';
import type { Db } from '../client';
import { disputes, bankLedgerEntries, transactions } from '../schema';

export type NewLedgerEntry = typeof bankLedgerEntries.$inferInsert;
export type NewDispute = typeof disputes.$inferInsert;

export function disputeInsert(db: Db, row: NewDispute) {
  return db.insert(disputes).values(row);
}

export function ledgerEntryInsert(db: Db, row: NewLedgerEntry) {
  return db.insert(bankLedgerEntries).values(row);
}

export function transactionStatusUpdate(
  db: Db,
  transactionId: string,
  status: (typeof transactions.$inferSelect)['status'],
) {
  return db.update(transactions).set({ status }).where(eq(transactions.id, transactionId));
}

export function disputeResolutionUpdate(
  db: Db,
  disputeId: string,
  resolution: {
    status: DisputeStatus;
    action: ResolutionAction;
    resolvedBy: Resolver;
    now: number;
  },
) {
  return db
    .update(disputes)
    .set({
      status: resolution.status,
      resolutionAction: resolution.action,
      resolvedBy: resolution.resolvedBy,
      resolvedAt: resolution.now,
      updatedAt: resolution.now,
    })
    .where(eq(disputes.id, disputeId));
}

export function disputeStatusUpdate(db: Db, disputeId: string, status: DisputeStatus, now: number) {
  return db.update(disputes).set({ status, updatedAt: now }).where(eq(disputes.id, disputeId));
}
