import {
  and,
  avg,
  count,
  eq,
  gte,
  inArray,
  isNotNull,
  lte,
  min,
  notInArray,
  sql,
} from 'drizzle-orm';
import { MS_PER_HOUR, SLA_AT_RISK_HOURS } from '@trails/shared';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { analystActions, disputes, investigations } from '../schema';

const OPEN_EXCLUDED = ['resolved', 'rejected'] as const;

export async function countDisputesByStatus(db: Db, scope: Scope) {
  return db
    .select({ status: disputes.status, count: count() })
    .from(disputes)
    .where(eq(disputes.workspaceId, scope.workspaceId))
    .groupBy(disputes.status);
}

export async function countTerminalByResolver(db: Db, scope: Scope) {
  return db
    .select({ resolvedBy: disputes.resolvedBy, count: count() })
    .from(disputes)
    .where(
      and(
        eq(disputes.workspaceId, scope.workspaceId),
        inArray(disputes.status, ['resolved', 'rejected']),
      ),
    )
    .groupBy(disputes.resolvedBy);
}

export async function countOverrides(db: Db, scope: Scope) {
  const rows = await db
    .select({ total: count() })
    .from(analystActions)
    .where(
      and(eq(analystActions.workspaceId, scope.workspaceId), eq(analystActions.action, 'override')),
    );
  return rows[0]?.total ?? 0;
}

export async function listFinishedInvestigations(db: Db, scope: Scope) {
  return db
    .select({
      id: investigations.id,
      profile: investigations.profile,
      model: investigations.model,
      startedAt: investigations.startedAt,
      finishedAt: investigations.finishedAt,
    })
    .from(investigations)
    .where(
      and(eq(investigations.workspaceId, scope.workspaceId), isNotNull(investigations.finishedAt)),
    );
}

export async function countSla(db: Db, scope: Scope, now: number) {
  const open = and(
    eq(disputes.workspaceId, scope.workspaceId),
    notInArray(disputes.status, [...OPEN_EXCLUDED]),
  );
  const [atRisk, breached] = await Promise.all([
    db
      .select({ total: count() })
      .from(disputes)
      .where(
        and(
          open,
          sql`${disputes.slaDueAt} > ${now}`,
          lte(disputes.slaDueAt, now + SLA_AT_RISK_HOURS * MS_PER_HOUR),
        ),
      ),
    db
      .select({ total: count() })
      .from(disputes)
      .where(and(open, lte(disputes.slaDueAt, now))),
  ]);
  return { atRisk: atRisk[0]?.total ?? 0, breached: breached[0]?.total ?? 0 };
}

export async function throughputByHour(db: Db, scope: Scope, since: number) {
  const bucket = sql<number>`cast(${investigations.finishedAt} / ${MS_PER_HOUR} as integer)`;
  return db
    .select({ hourBucket: bucket, count: count() })
    .from(investigations)
    .where(
      and(
        eq(investigations.workspaceId, scope.workspaceId),
        isNotNull(investigations.finishedAt),
        gte(investigations.finishedAt, since),
      ),
    )
    .groupBy(bucket)
    .orderBy(bucket);
}

export async function countByClassifiedType(db: Db, scope: Scope) {
  return db
    .select({ type: disputes.classifiedType, count: count() })
    .from(disputes)
    .where(and(eq(disputes.workspaceId, scope.workspaceId), isNotNull(disputes.classifiedType)))
    .groupBy(disputes.classifiedType);
}

export async function providerUsage(db: Db, scope: Scope) {
  return db
    .select({
      profile: investigations.profile,
      model: investigations.model,
      count: count(),
      avgMs: avg(sql`${investigations.finishedAt} - ${investigations.startedAt}`),
    })
    .from(investigations)
    .where(
      and(eq(investigations.workspaceId, scope.workspaceId), isNotNull(investigations.finishedAt)),
    )
    .groupBy(investigations.profile, investigations.model);
}

export async function countOutcomesByType(db: Db, scope: Scope) {
  return db
    .select({
      type: disputes.classifiedType,
      status: disputes.status,
      resolvedBy: disputes.resolvedBy,
      count: count(),
    })
    .from(disputes)
    .where(and(eq(disputes.workspaceId, scope.workspaceId), isNotNull(disputes.classifiedType)))
    .groupBy(disputes.classifiedType, disputes.status, disputes.resolvedBy);
}

export async function oldestReviewCreatedAt(db: Db, scope: Scope) {
  const rows = await db
    .select({ oldest: min(disputes.createdAt) })
    .from(disputes)
    .where(
      and(
        eq(disputes.workspaceId, scope.workspaceId),
        inArray(disputes.status, ['awaiting_review', 'escalated']),
      ),
    );
  return rows[0]?.oldest ?? null;
}
