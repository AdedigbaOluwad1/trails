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
import { caseTypes, cases, investigations, ledgerEntries } from '../schema';

const OPEN_EXCLUDED = ['resolved', 'rejected', 'failed'] as const;

export async function countCasesByState(db: Db, scope: Scope) {
  return db
    .select({ status: cases.state, count: count() })
    .from(cases)
    .where(eq(cases.workspaceId, scope.workspaceId))
    .groupBy(cases.state);
}

export async function countTerminalByResolver(db: Db, scope: Scope) {
  return db
    .select({ resolvedBy: cases.resolvedBy, count: count() })
    .from(cases)
    .where(
      and(eq(cases.workspaceId, scope.workspaceId), inArray(cases.state, ['resolved', 'rejected'])),
    )
    .groupBy(cases.resolvedBy);
}

export async function countOverrides(db: Db, scope: Scope) {
  const rows = await db
    .select({ total: count() })
    .from(ledgerEntries)
    .where(
      and(
        eq(ledgerEntries.workspaceId, scope.workspaceId),
        eq(ledgerEntries.kind, 'analyst_action'),
        sql`json_extract(${ledgerEntries.inputJson}, '$.action') = 'override'`,
      ),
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
    eq(cases.workspaceId, scope.workspaceId),
    notInArray(cases.state, [...OPEN_EXCLUDED]),
  );
  const [atRisk, breached] = await Promise.all([
    db
      .select({ total: count() })
      .from(cases)
      .where(
        and(
          open,
          sql`${cases.dueAt} > ${now}`,
          lte(cases.dueAt, now + SLA_AT_RISK_HOURS * MS_PER_HOUR),
        ),
      ),
    db
      .select({ total: count() })
      .from(cases)
      .where(and(open, lte(cases.dueAt, now))),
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

export async function countByCaseType(db: Db, scope: Scope) {
  return db
    .select({ type: caseTypes.name, count: count() })
    .from(cases)
    .innerJoin(caseTypes, eq(caseTypes.id, cases.caseTypeId))
    .where(eq(cases.workspaceId, scope.workspaceId))
    .groupBy(caseTypes.name);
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
      type: caseTypes.name,
      status: cases.state,
      resolvedBy: cases.resolvedBy,
      count: count(),
    })
    .from(cases)
    .innerJoin(caseTypes, eq(caseTypes.id, cases.caseTypeId))
    .where(eq(cases.workspaceId, scope.workspaceId))
    .groupBy(caseTypes.name, cases.state, cases.resolvedBy);
}

export async function oldestReviewCreatedAt(db: Db, scope: Scope) {
  const rows = await db
    .select({ oldest: min(cases.createdAt) })
    .from(cases)
    .where(
      and(
        eq(cases.workspaceId, scope.workspaceId),
        inArray(cases.state, ['awaiting_review', 'escalated']),
      ),
    );
  return rows[0]?.oldest ?? null;
}
