import { and, desc, eq, gte, inArray, isNotNull } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { caseTypeVersions, investigations } from '../schema';

export type NewInvestigation = Omit<typeof investigations.$inferInsert, 'workspaceId'>;
export type InvestigationRow = typeof investigations.$inferSelect;
export type InvestigationPatch = Partial<
  Omit<NewInvestigation, 'id' | 'disputeId' | 'caseId' | 'attempt'>
>;

export async function insertInvestigation(db: Db, scope: Scope, row: NewInvestigation) {
  await db.insert(investigations).values({ ...row, workspaceId: scope.workspaceId });
}

export async function getInvestigationById(db: Db, scope: Scope, id: string) {
  const rows = await db
    .select()
    .from(investigations)
    .where(and(eq(investigations.workspaceId, scope.workspaceId), eq(investigations.id, id)))
    .limit(1);
  return rows[0];
}

export async function getLatestInvestigation(db: Db, scope: Scope, disputeId: string) {
  const rows = await db
    .select()
    .from(investigations)
    .where(
      and(
        eq(investigations.workspaceId, scope.workspaceId),
        eq(investigations.disputeId, disputeId),
      ),
    )
    .orderBy(desc(investigations.attempt))
    .limit(1);
  return rows[0];
}

export async function getLatestInvestigationForCase(db: Db, scope: Scope, caseId: string) {
  const rows = await db
    .select()
    .from(investigations)
    .where(
      and(eq(investigations.workspaceId, scope.workspaceId), eq(investigations.caseId, caseId)),
    )
    .orderBy(desc(investigations.attempt))
    .limit(1);
  return rows[0];
}

export async function nextCaseAttempt(db: Db, scope: Scope, caseId: string) {
  const latest = await getLatestInvestigationForCase(db, scope, caseId);
  return (latest?.attempt ?? 0) + 1;
}

export async function nextAttempt(db: Db, scope: Scope, disputeId: string) {
  const latest = await getLatestInvestigation(db, scope, disputeId);
  return (latest?.attempt ?? 0) + 1;
}

export async function updateInvestigation(
  db: Db,
  scope: Scope,
  id: string,
  patch: InvestigationPatch,
) {
  await db
    .update(investigations)
    .set(patch)
    .where(and(eq(investigations.workspaceId, scope.workspaceId), eq(investigations.id, id)));
}

export function customerMessageUpdate(
  db: Db,
  scope: Scope,
  investigationId: string,
  message: string,
) {
  return db
    .update(investigations)
    .set({ customerMessage: message })
    .where(
      and(
        eq(investigations.workspaceId, scope.workspaceId),
        eq(investigations.id, investigationId),
      ),
    );
}

export async function listCompletedForCaseType(
  db: Db,
  scope: Scope,
  caseTypeId: string,
  since: number | undefined,
  limit: number,
) {
  const versionIds = db
    .select({ id: caseTypeVersions.id })
    .from(caseTypeVersions)
    .where(
      and(
        eq(caseTypeVersions.workspaceId, scope.workspaceId),
        eq(caseTypeVersions.caseTypeId, caseTypeId),
      ),
    );
  return db
    .select()
    .from(investigations)
    .where(
      and(
        eq(investigations.workspaceId, scope.workspaceId),
        eq(investigations.status, 'completed'),
        isNotNull(investigations.caseTypeVersionId),
        inArray(investigations.caseTypeVersionId, versionIds),
        ...(since === undefined ? [] : [gte(investigations.startedAt, since)]),
      ),
    )
    .orderBy(desc(investigations.startedAt), desc(investigations.id))
    .limit(limit);
}
