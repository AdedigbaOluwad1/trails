import { and, asc, desc, eq } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { ledgerEntries } from '../schema';

export type LedgerEntryRow = typeof ledgerEntries.$inferSelect;
export type NewLedgerEntry = Omit<typeof ledgerEntries.$inferInsert, 'workspaceId'>;

export async function insertLedgerEntry(db: Db, scope: Scope, row: NewLedgerEntry) {
  await db.insert(ledgerEntries).values({ ...row, workspaceId: scope.workspaceId });
}

export async function getWorkspaceHeadEntry(db: Db, scope: Scope) {
  const rows = await db
    .select()
    .from(ledgerEntries)
    .where(eq(ledgerEntries.workspaceId, scope.workspaceId))
    .orderBy(desc(ledgerEntries.wsSeq))
    .limit(1);
  return rows[0];
}

export async function getCaseHeadEntry(db: Db, scope: Scope, caseId: string) {
  const rows = await db
    .select()
    .from(ledgerEntries)
    .where(and(eq(ledgerEntries.workspaceId, scope.workspaceId), eq(ledgerEntries.caseId, caseId)))
    .orderBy(desc(ledgerEntries.seq))
    .limit(1);
  return rows[0];
}

export async function listInvestigationEntries(db: Db, scope: Scope, investigationId: string) {
  return db
    .select()
    .from(ledgerEntries)
    .where(
      and(
        eq(ledgerEntries.workspaceId, scope.workspaceId),
        eq(ledgerEntries.investigationId, investigationId),
      ),
    )
    .orderBy(asc(ledgerEntries.wsSeq));
}

export async function listCaseEntries(db: Db, scope: Scope, caseId: string) {
  return db
    .select()
    .from(ledgerEntries)
    .where(and(eq(ledgerEntries.workspaceId, scope.workspaceId), eq(ledgerEntries.caseId, caseId)))
    .orderBy(asc(ledgerEntries.seq));
}
