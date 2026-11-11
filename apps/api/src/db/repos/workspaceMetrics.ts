import { and, count, eq, gt, isNotNull, lte, notInArray, sql } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { cases, investigations } from '../schema';

const OPEN_EXCLUDED = ['resolved', 'rejected', 'failed'] as const;

export async function countCasesForMetrics(db: Db, scope: Scope) {
  const rows = await db
    .select({ total: count() })
    .from(cases)
    .where(eq(cases.workspaceId, scope.workspaceId));
  return rows[0]?.total ?? 0;
}

export async function investigationTotals(db: Db, scope: Scope) {
  const rows = await db
    .select({
      total: count(),
      tokens: sql<number>`coalesce(sum(${investigations.tokensIn} + ${investigations.tokensOut}), 0)`,
    })
    .from(investigations)
    .where(
      and(eq(investigations.workspaceId, scope.workspaceId), isNotNull(investigations.caseId)),
    );
  return { total: rows[0]?.total ?? 0, tokens: Number(rows[0]?.tokens ?? 0) };
}

export async function countResolvedByResolver(db: Db, scope: Scope) {
  return db
    .select({ resolver: cases.resolvedBy, total: count() })
    .from(cases)
    .where(and(eq(cases.workspaceId, scope.workspaceId), isNotNull(cases.resolvedBy)))
    .groupBy(cases.resolvedBy);
}

export async function countCaseDeadlinesAtRisk(db: Db, scope: Scope, now: number, until: number) {
  const rows = await db
    .select({ total: count() })
    .from(cases)
    .where(
      and(
        eq(cases.workspaceId, scope.workspaceId),
        notInArray(cases.state, [...OPEN_EXCLUDED]),
        gt(cases.dueAt, now),
        lte(cases.dueAt, until),
      ),
    );
  return rows[0]?.total ?? 0;
}
