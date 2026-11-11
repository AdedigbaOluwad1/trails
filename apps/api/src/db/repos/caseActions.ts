import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { actionEvents, actions, webhookEndpoints } from '../schema';

export type CaseActionRow = typeof actions.$inferSelect;
export type NewCaseAction = Omit<typeof actions.$inferInsert, 'workspaceId'>;
export type ActionEventRow = typeof actionEvents.$inferSelect;
export type NewActionEvent = Omit<typeof actionEvents.$inferInsert, 'workspaceId'>;

export async function insertCaseAction(db: Db, scope: Scope, row: NewCaseAction) {
  await db.insert(actions).values({ ...row, workspaceId: scope.workspaceId });
}

export async function insertActionEvent(db: Db, scope: Scope, row: NewActionEvent) {
  await db.insert(actionEvents).values({ ...row, workspaceId: scope.workspaceId });
}

export async function getCaseAction(db: Db, scope: Scope, id: string) {
  const rows = await db
    .select()
    .from(actions)
    .where(and(eq(actions.workspaceId, scope.workspaceId), eq(actions.id, id)))
    .limit(1);
  return rows[0];
}

export async function getCaseActionByKey(db: Db, scope: Scope, caseId: string, key: string) {
  const rows = await db
    .select()
    .from(actions)
    .where(
      and(
        eq(actions.workspaceId, scope.workspaceId),
        eq(actions.caseId, caseId),
        eq(actions.actionKey, key),
      ),
    )
    .limit(1);
  return rows[0];
}

export async function listActionEvents(db: Db, scope: Scope, actionId: string) {
  return db
    .select()
    .from(actionEvents)
    .where(
      and(eq(actionEvents.workspaceId, scope.workspaceId), eq(actionEvents.actionId, actionId)),
    )
    .orderBy(actionEvents.seq);
}

export async function listEventsForActions(db: Db, scope: Scope, actionIds: string[]) {
  if (actionIds.length === 0) return [];
  return db
    .select()
    .from(actionEvents)
    .where(
      and(
        eq(actionEvents.workspaceId, scope.workspaceId),
        inArray(actionEvents.actionId, actionIds),
      ),
    )
    .orderBy(actionEvents.actionId, actionEvents.seq);
}

export async function listWorkspaceActions(db: Db, scope: Scope) {
  return db
    .select()
    .from(actions)
    .where(eq(actions.workspaceId, scope.workspaceId))
    .orderBy(sql`${actions.createdAt} desc`, sql`${actions.id} desc`);
}

export async function approvedTotalsSince(db: Db, scope: Scope, since: number) {
  const rows = await db
    .select({
      count: sql<number>`count(distinct ${actions.id})`,
      total: sql<number>`coalesce(sum(${actions.amountMinor}), 0)`,
    })
    .from(actionEvents)
    .innerJoin(actions, eq(actions.id, actionEvents.actionId))
    .where(
      and(
        eq(actionEvents.workspaceId, scope.workspaceId),
        eq(actionEvents.state, 'approved'),
        gte(actionEvents.createdAt, since),
      ),
    );
  return { count: Number(rows[0]?.count ?? 0), total: Number(rows[0]?.total ?? 0) };
}

export async function getWebhookEndpointByName(db: Db, scope: Scope, name: string) {
  const rows = await db
    .select()
    .from(webhookEndpoints)
    .where(
      and(eq(webhookEndpoints.workspaceId, scope.workspaceId), eq(webhookEndpoints.name, name)),
    )
    .limit(1);
  return rows[0];
}
