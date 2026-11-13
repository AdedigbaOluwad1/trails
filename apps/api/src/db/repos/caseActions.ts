import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { actionEvents, actions, cases, webhookEndpoints } from '../schema';

type CaseRow = typeof cases.$inferSelect;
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

export async function approvedTotalsSince(
  db: Db,
  scope: Scope,
  since: number,
  toBase: (amountMinor: number, currency: CaseRow['currency']) => number | null = (amount) =>
    amount,
) {
  const rows = await db
    .selectDistinct({
      id: actions.id,
      amountMinor: actions.amountMinor,
      currency: cases.currency,
    })
    .from(actionEvents)
    .innerJoin(actions, eq(actions.id, actionEvents.actionId))
    .innerJoin(cases, eq(cases.id, actions.caseId))
    .where(
      and(
        eq(actionEvents.workspaceId, scope.workspaceId),
        eq(actionEvents.state, 'approved'),
        gte(actionEvents.createdAt, since),
      ),
    );
  let total = 0;
  for (const row of rows) {
    if (row.amountMinor === null) continue;
    total += toBase(row.amountMinor, row.currency) ?? 0;
  }
  return { count: rows.length, total };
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
