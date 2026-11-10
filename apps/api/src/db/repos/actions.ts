import { asc, eq } from 'drizzle-orm';
import type { Db } from '../client';
import { analystActions } from '../schema';

export type NewAnalystAction = typeof analystActions.$inferInsert;
export type AnalystActionRow = typeof analystActions.$inferSelect;

export async function insertAction(db: Db, row: NewAnalystAction) {
  await db.insert(analystActions).values(row);
}

export async function listActionsForDispute(db: Db, disputeId: string) {
  return db
    .select()
    .from(analystActions)
    .where(eq(analystActions.disputeId, disputeId))
    .orderBy(asc(analystActions.createdAt), asc(analystActions.id));
}

export function actionInsert(db: Db, row: NewAnalystAction) {
  return db.insert(analystActions).values(row);
}
