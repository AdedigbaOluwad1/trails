import { and, eq } from 'drizzle-orm';
import type { DisputeStatus, ResolutionAction, Resolver } from '@trails/shared';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { disputes, bankLedgerEntries, transactions } from '../schema';

export type NewLedgerEntry = typeof bankLedgerEntries.$inferInsert;
export type NewDispute = Omit<typeof disputes.$inferInsert, 'workspaceId'>;

export function disputeInsert(db: Db, scope: Scope, row: NewDispute) {
  return db.insert(disputes).values({ ...row, workspaceId: scope.workspaceId });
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
  scope: Scope,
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
    .where(and(eq(disputes.workspaceId, scope.workspaceId), eq(disputes.id, disputeId)));
}

export function disputeStatusUpdate(
  db: Db,
  scope: Scope,
  disputeId: string,
  status: DisputeStatus,
  now: number,
) {
  return db
    .update(disputes)
    .set({ status, updatedAt: now })
    .where(and(eq(disputes.workspaceId, scope.workspaceId), eq(disputes.id, disputeId)));
}
