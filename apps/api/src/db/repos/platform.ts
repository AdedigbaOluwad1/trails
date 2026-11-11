import { and, count, desc, eq, gte, like, sql } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { platformCounters, platformOperators, staff, tenantInvites, workspaces } from '../schema';

export type WorkspaceRow = typeof workspaces.$inferSelect;
export type NewWorkspace = typeof workspaces.$inferInsert;
export type PlatformOperatorRow = typeof platformOperators.$inferSelect;
export type NewTenantInvite = typeof tenantInvites.$inferInsert;
export type CounterRow = typeof platformCounters.$inferSelect;

export const DAY_PERIOD_PATTERN = '____-__-__';

export async function getActiveOperatorByEmail(db: Db, email: string) {
  const rows = await db
    .select()
    .from(platformOperators)
    .where(and(eq(platformOperators.email, email), eq(platformOperators.status, 'active')))
    .limit(1);
  return rows[0];
}

export async function getWorkspaceById(db: Db, id: string) {
  const rows = await db.select().from(workspaces).where(eq(workspaces.id, id)).limit(1);
  return rows[0];
}

export async function listWorkspaces(db: Db, page: number, pageSize: number) {
  const [items, totals] = await Promise.all([
    db
      .select()
      .from(workspaces)
      .orderBy(desc(workspaces.createdAt), desc(workspaces.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ total: count() }).from(workspaces),
  ]);
  return { items, total: totals[0]?.total ?? 0 };
}

export async function countWorkspacesByStatus(db: Db) {
  return db
    .select({ status: workspaces.status, total: count() })
    .from(workspaces)
    .groupBy(workspaces.status);
}

export function workspaceInsert(db: Db, row: NewWorkspace) {
  return db.insert(workspaces).values(row);
}

export function workspaceStatusUpdate(
  db: Db,
  id: string,
  status: WorkspaceRow['status'],
  now: number,
) {
  return db.update(workspaces).set({ status, updatedAt: now }).where(eq(workspaces.id, id));
}

export function tenantInviteInsert(db: Db, row: NewTenantInvite) {
  return db.insert(tenantInvites).values(row);
}

export async function countStaffByWorkspaceAcrossWorkspaces(db: Db) {
  return db
    .select({ workspaceId: staff.workspaceId, total: count() })
    .from(staff)
    .groupBy(staff.workspaceId);
}

export function counterAdd(
  db: Db,
  scope: Scope,
  metric: string,
  period: string,
  delta: number,
  now: number,
) {
  return db
    .insert(platformCounters)
    .values({ workspaceId: scope.workspaceId, metric, period, value: delta, updatedAt: now })
    .onConflictDoUpdate({
      target: [platformCounters.workspaceId, platformCounters.metric, platformCounters.period],
      set: { value: sql`${platformCounters.value} + ${delta}`, updatedAt: now },
    });
}

export function counterSet(
  db: Db,
  scope: Scope,
  metric: string,
  period: string,
  value: number,
  now: number,
) {
  return db
    .insert(platformCounters)
    .values({ workspaceId: scope.workspaceId, metric, period, value, updatedAt: now })
    .onConflictDoUpdate({
      target: [platformCounters.workspaceId, platformCounters.metric, platformCounters.period],
      set: { value, updatedAt: now },
    });
}

export async function listDailyCountersAcrossWorkspaces(db: Db, sinceDay: string) {
  return db
    .select({
      metric: platformCounters.metric,
      period: platformCounters.period,
      total: sql<number>`sum(${platformCounters.value})`,
    })
    .from(platformCounters)
    .where(
      and(
        like(platformCounters.period, DAY_PERIOD_PATTERN),
        gte(platformCounters.period, sinceDay),
      ),
    )
    .groupBy(platformCounters.metric, platformCounters.period);
}

export async function listTenantTotalsAcrossWorkspaces(db: Db) {
  return db
    .select({
      workspaceId: platformCounters.workspaceId,
      metric: platformCounters.metric,
      total: sql<number>`sum(${platformCounters.value})`,
    })
    .from(platformCounters)
    .where(like(platformCounters.period, DAY_PERIOD_PATTERN))
    .groupBy(platformCounters.workspaceId, platformCounters.metric);
}

export async function listPeriodTotalsAcrossWorkspaces(db: Db, period: string) {
  return db
    .select({
      metric: platformCounters.metric,
      total: sql<number>`sum(${platformCounters.value})`,
    })
    .from(platformCounters)
    .where(eq(platformCounters.period, period))
    .groupBy(platformCounters.metric);
}

export async function listGaugesAcrossWorkspaces(db: Db) {
  return db.select().from(platformCounters).where(eq(platformCounters.period, 'now'));
}
