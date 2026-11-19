import { and, desc, eq, gte, inArray, isNotNull, isNull, ne, notLike, or, sql } from 'drizzle-orm';
import { BASE_CURRENCY, REVIEW_STATES } from '@trails/shared';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { actionEvents, actions, caseTypes, cases, investigations, ledgerEntries } from '../schema';

export async function listCasesSince(db: Db, scope: Scope, since: number) {
  return db
    .select({
      id: cases.id,
      status: cases.state,
      caseType: caseTypes.name,
      amountMinor: cases.amountMinor,
      slaDueAt: cases.dueAt,
      createdAt: cases.createdAt,
      updatedAt: cases.updatedAt,
      resolvedAt: cases.resolvedAt,
      resolvedBy: cases.resolvedBy,
    })
    .from(cases)
    .innerJoin(caseTypes, eq(caseTypes.id, cases.caseTypeId))
    .where(
      and(
        eq(cases.workspaceId, scope.workspaceId),
        or(gte(cases.createdAt, since), isNull(cases.resolvedAt), gte(cases.resolvedAt, since)),
      ),
    );
}

export async function listReviewQueue(db: Db, scope: Scope, limit: number) {
  return db
    .select({
      id: cases.id,
      externalRef: cases.externalRef,
      caseType: caseTypes.name,
      caseTypeVersionId: cases.caseTypeVersionId,
      amountMinor: cases.amountMinor,
      currency: cases.currency,
      state: cases.state,
      sensitive: cases.sensitive,
      slaDueAt: cases.dueAt,
      createdAt: cases.createdAt,
    })
    .from(cases)
    .innerJoin(caseTypes, eq(caseTypes.id, cases.caseTypeId))
    .where(and(eq(cases.workspaceId, scope.workspaceId), inArray(cases.state, [...REVIEW_STATES])))
    .orderBy(cases.dueAt)
    .limit(limit);
}

export async function reviewTotals(db: Db, scope: Scope) {
  const rows = await db
    .select({
      total: sql<number>`count(*)`,
      value: sql<number>`coalesce(sum(case when ${cases.currency} = ${BASE_CURRENCY} then ${cases.amountMinor} else 0 end), 0)`,
    })
    .from(cases)
    .where(and(eq(cases.workspaceId, scope.workspaceId), inArray(cases.state, [...REVIEW_STATES])));
  return { count: Number(rows[0]?.total ?? 0), valueMinor: Number(rows[0]?.value ?? 0) };
}

export async function latestInvestigationsForCases(
  db: Db,
  scope: Scope,
  caseIds: readonly string[],
) {
  if (caseIds.length === 0) return [];
  const rows = await db
    .select()
    .from(investigations)
    .where(
      and(
        eq(investigations.workspaceId, scope.workspaceId),
        inArray(investigations.caseId, [...caseIds]),
      ),
    )
    .orderBy(desc(investigations.attempt));
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (!row.caseId || seen.has(row.caseId)) return false;
    seen.add(row.caseId);
    return true;
  });
}

export interface AnalystActionRow {
  id: string;
  caseId: string;
  caseType: string | null;
  actor: string;
  action: string;
  outcome: string | null;
  reason: string | null;
  createdAt: number;
}

interface LedgerAction {
  action?: unknown;
  actor?: unknown;
  to?: unknown;
  reason?: unknown;
}

const asText = (value: unknown) => (typeof value === 'string' ? value : null);

function parseLedgerAction(json: string): LedgerAction {
  try {
    const parsed: unknown = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? (parsed as LedgerAction) : {};
  } catch {
    return {};
  }
}

export async function listAnalystActionRows(
  db: Db,
  scope: Scope,
  since: number,
  limit = 1000,
): Promise<AnalystActionRow[]> {
  const [ledger, decisions] = await Promise.all([
    db
      .select({
        id: ledgerEntries.id,
        caseId: ledgerEntries.caseId,
        caseType: caseTypes.name,
        inputJson: ledgerEntries.inputJson,
        createdAt: ledgerEntries.createdAt,
      })
      .from(ledgerEntries)
      .innerJoin(cases, eq(cases.id, ledgerEntries.caseId))
      .innerJoin(caseTypes, eq(caseTypes.id, cases.caseTypeId))
      .where(
        and(
          eq(ledgerEntries.workspaceId, scope.workspaceId),
          eq(ledgerEntries.kind, 'analyst_action'),
          gte(ledgerEntries.createdAt, since),
        ),
      )
      .orderBy(desc(ledgerEntries.createdAt))
      .limit(limit),
    db
      .select({
        id: actionEvents.id,
        caseId: actions.caseId,
        caseType: caseTypes.name,
        state: actionEvents.state,
        actor: actionEvents.actor,
        reason: actionEvents.reason,
        actionKey: actions.actionKey,
        createdAt: actionEvents.createdAt,
      })
      .from(actionEvents)
      .innerJoin(actions, eq(actions.id, actionEvents.actionId))
      .innerJoin(cases, eq(cases.id, actions.caseId))
      .innerJoin(caseTypes, eq(caseTypes.id, cases.caseTypeId))
      .where(
        and(
          eq(actionEvents.workspaceId, scope.workspaceId),
          inArray(actionEvents.state, ['approved', 'rejected']),
          ne(actionEvents.actor, 'agent'),
          notLike(actionEvents.actor, 'system%'),
          gte(actionEvents.createdAt, since),
        ),
      )
      .orderBy(desc(actionEvents.createdAt))
      .limit(limit),
  ]);

  const fromLedger = ledger.flatMap((row) => {
    if (!row.caseId) return [];
    const input = parseLedgerAction(row.inputJson);
    const action = asText(input.action);
    if (!action) return [];
    return [
      {
        id: row.id,
        caseId: row.caseId,
        caseType: row.caseType,
        actor: asText(input.actor) ?? 'unknown',
        action,
        outcome: asText(input.to),
        reason: asText(input.reason),
        createdAt: row.createdAt,
      },
    ];
  });
  const fromDecisions = decisions.map((row) => ({
    id: row.id,
    caseId: row.caseId,
    caseType: row.caseType,
    actor: row.actor,
    action: row.state === 'approved' ? 'approve' : 'reject',
    outcome: row.actionKey,
    reason: row.reason,
    createdAt: row.createdAt,
  }));
  return [...fromLedger, ...fromDecisions].sort((a, b) => b.createdAt - a.createdAt);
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
