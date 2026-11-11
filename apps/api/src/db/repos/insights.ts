import { and, count, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { analystActions, customers, disputes, investigations } from '../schema';

export async function listCasesSince(db: Db, scope: Scope, since: number) {
  return db
    .select({
      id: disputes.id,
      status: disputes.status,
      classifiedType: disputes.classifiedType,
      amountMinor: disputes.amountMinor,
      slaDueAt: disputes.slaDueAt,
      createdAt: disputes.createdAt,
      updatedAt: disputes.updatedAt,
      resolvedAt: disputes.resolvedAt,
      resolvedBy: disputes.resolvedBy,
    })
    .from(disputes)
    .where(
      and(
        eq(disputes.workspaceId, scope.workspaceId),
        or(
          gte(disputes.createdAt, since),
          isNull(disputes.resolvedAt),
          gte(disputes.resolvedAt, since),
        ),
      ),
    );
}

export async function listReviewQueue(db: Db, scope: Scope, limit: number) {
  return db
    .select({
      id: disputes.id,
      customerName: customers.fullName,
      classifiedType: disputes.classifiedType,
      amountMinor: disputes.amountMinor,
      slaDueAt: disputes.slaDueAt,
    })
    .from(disputes)
    .innerJoin(customers, eq(customers.id, disputes.customerId))
    .where(
      and(
        eq(disputes.workspaceId, scope.workspaceId),
        inArray(disputes.status, ['awaiting_review', 'escalated']),
      ),
    )
    .orderBy(disputes.slaDueAt)
    .limit(limit);
}

export async function reviewTotals(db: Db, scope: Scope) {
  const rows = await db
    .select({ total: count(), value: sql<number>`coalesce(sum(${disputes.amountMinor}), 0)` })
    .from(disputes)
    .where(
      and(
        eq(disputes.workspaceId, scope.workspaceId),
        inArray(disputes.status, ['awaiting_review', 'escalated']),
      ),
    );
  return { count: rows[0]?.total ?? 0, valueMinor: Number(rows[0]?.value ?? 0) };
}

export async function latestInvestigationsFor(db: Db, scope: Scope, disputeIds: readonly string[]) {
  if (disputeIds.length === 0) return [];
  const rows = await db
    .select()
    .from(investigations)
    .where(
      and(
        eq(investigations.workspaceId, scope.workspaceId),
        inArray(investigations.disputeId, [...disputeIds]),
      ),
    )
    .orderBy(desc(investigations.attempt));
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (!row.disputeId || seen.has(row.disputeId)) return false;
    seen.add(row.disputeId);
    return true;
  });
}

export async function listAnalystActionsSince(db: Db, scope: Scope, since: number) {
  return db
    .select({
      disputeId: analystActions.disputeId,
      action: analystActions.action,
      overrideAction: analystActions.overrideAction,
      reason: analystActions.reason,
      createdAt: analystActions.createdAt,
      classifiedType: disputes.classifiedType,
    })
    .from(analystActions)
    .innerJoin(disputes, eq(disputes.id, analystActions.disputeId))
    .where(
      and(eq(analystActions.workspaceId, scope.workspaceId), gte(analystActions.createdAt, since)),
    );
}

export async function recentFinishedInvestigationIds(db: Db, scope: Scope, limit: number) {
  const rows = await db
    .select({ id: investigations.id })
    .from(investigations)
    .where(
      and(eq(investigations.workspaceId, scope.workspaceId), isNotNull(investigations.finishedAt)),
    )
    .orderBy(desc(investigations.finishedAt))
    .limit(limit);
  return rows.map((row) => row.id);
}
