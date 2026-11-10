import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { analystActions } from '../schema';

export type NewAnalystAction = Omit<typeof analystActions.$inferInsert, 'workspaceId'>;
export type AnalystActionRow = typeof analystActions.$inferSelect;

export async function insertAction(db: Db, scope: Scope, row: NewAnalystAction) {
  await db.insert(analystActions).values({ ...row, workspaceId: scope.workspaceId });
}

export async function listActionsForDispute(db: Db, scope: Scope, disputeId: string) {
  return db
    .select()
    .from(analystActions)
    .where(
      and(
        eq(analystActions.workspaceId, scope.workspaceId),
        eq(analystActions.disputeId, disputeId),
      ),
    )
    .orderBy(asc(analystActions.createdAt), asc(analystActions.id));
}

export function actionInsert(db: Db, scope: Scope, row: NewAnalystAction) {
  return db.insert(analystActions).values({ ...row, workspaceId: scope.workspaceId });
}
