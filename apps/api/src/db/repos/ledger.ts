import { and, asc, count, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { ledgerAnchors, ledgerBlocks, ledgerEntries } from '../schema';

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

export type LedgerBlockRow = typeof ledgerBlocks.$inferSelect;
export type NewLedgerBlock = Omit<typeof ledgerBlocks.$inferInsert, 'workspaceId'>;
export type LedgerAnchorRow = typeof ledgerAnchors.$inferSelect;
export type NewLedgerAnchor = Omit<typeof ledgerAnchors.$inferInsert, 'workspaceId'>;

export async function listEntriesFrom(db: Db, scope: Scope, fromWsSeq: number, limit: number) {
  return db
    .select()
    .from(ledgerEntries)
    .where(
      and(eq(ledgerEntries.workspaceId, scope.workspaceId), gte(ledgerEntries.wsSeq, fromWsSeq)),
    )
    .orderBy(asc(ledgerEntries.wsSeq))
    .limit(limit);
}

export async function listEntriesByKind(
  db: Db,
  scope: Scope,
  kind: (typeof ledgerEntries.$inferSelect)['kind'],
  tool: string,
) {
  return db
    .select()
    .from(ledgerEntries)
    .where(
      and(
        eq(ledgerEntries.workspaceId, scope.workspaceId),
        eq(ledgerEntries.kind, kind),
        eq(ledgerEntries.tool, tool),
      ),
    )
    .orderBy(asc(ledgerEntries.wsSeq));
}

export async function countBreakGlassReads(db: Db, scope: Scope, grantIds: string[]) {
  const counts = new Map<string, number>();
  if (grantIds.length === 0) return counts;
  const rows = await db
    .select({
      grantId: sql<string>`json_extract(${ledgerEntries.inputJson}, '$.grant_id')`,
      total: sql<number>`count(*)`,
    })
    .from(ledgerEntries)
    .where(
      and(
        eq(ledgerEntries.workspaceId, scope.workspaceId),
        eq(ledgerEntries.kind, 'break_glass_read'),
        inArray(sql`json_extract(${ledgerEntries.inputJson}, '$.grant_id')`, grantIds),
      ),
    )
    .groupBy(sql`json_extract(${ledgerEntries.inputJson}, '$.grant_id')`);
  for (const row of rows) counts.set(row.grantId, Number(row.total));
  return counts;
}

export async function getLastBlock(db: Db, scope: Scope) {
  const rows = await db
    .select()
    .from(ledgerBlocks)
    .where(eq(ledgerBlocks.workspaceId, scope.workspaceId))
    .orderBy(desc(ledgerBlocks.blockNo))
    .limit(1);
  return rows[0];
}

export async function listBlocks(db: Db, scope: Scope) {
  return db
    .select()
    .from(ledgerBlocks)
    .where(eq(ledgerBlocks.workspaceId, scope.workspaceId))
    .orderBy(asc(ledgerBlocks.blockNo));
}

export async function insertLedgerBlock(db: Db, scope: Scope, row: NewLedgerBlock) {
  await db.insert(ledgerBlocks).values({ ...row, workspaceId: scope.workspaceId });
}

export async function insertLedgerAnchor(db: Db, scope: Scope, row: NewLedgerAnchor) {
  await db.insert(ledgerAnchors).values({ ...row, workspaceId: scope.workspaceId });
}

export async function listAnchorsForBlocks(db: Db, scope: Scope, blockIds: string[]) {
  if (blockIds.length === 0) return [];
  return db
    .select()
    .from(ledgerAnchors)
    .where(
      and(
        eq(ledgerAnchors.workspaceId, scope.workspaceId),
        inArray(ledgerAnchors.blockId, blockIds),
      ),
    )
    .orderBy(asc(ledgerAnchors.createdAt));
}

export async function listEntryPage(
  db: Db,
  scope: Scope,
  filter: { caseId?: string; kind?: LedgerEntryRow['kind'] },
  page: number,
  pageSize: number,
) {
  const where = and(
    eq(ledgerEntries.workspaceId, scope.workspaceId),
    filter.caseId ? eq(ledgerEntries.caseId, filter.caseId) : undefined,
    filter.kind ? eq(ledgerEntries.kind, filter.kind) : undefined,
  );
  const [items, total] = await Promise.all([
    db
      .select()
      .from(ledgerEntries)
      .where(where)
      .orderBy(desc(ledgerEntries.wsSeq))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ total: count() }).from(ledgerEntries).where(where),
  ]);
  return { items, total: total[0]?.total ?? 0 };
}

export async function listRecentAnchors(db: Db, scope: Scope, limit: number) {
  return db
    .select()
    .from(ledgerAnchors)
    .where(eq(ledgerAnchors.workspaceId, scope.workspaceId))
    .orderBy(desc(ledgerAnchors.createdAt), desc(ledgerAnchors.id))
    .limit(limit);
}
