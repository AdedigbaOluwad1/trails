import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { investigations } from '../schema';

export type NewInvestigation = Omit<typeof investigations.$inferInsert, 'workspaceId'>;
export type InvestigationRow = typeof investigations.$inferSelect;
export type InvestigationPatch = Partial<Omit<NewInvestigation, 'id' | 'disputeId' | 'attempt'>>;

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
