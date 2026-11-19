import { and, desc, eq, inArray, lt, or, sql } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { caseNotices } from '../../live/protocol';
import { publishLive } from '../../live/publish';
import { actionEvents, actions, caseTypes, cases, investigations } from '../schema';

export type CaseRow = typeof cases.$inferSelect;
export type NewCase = Omit<typeof cases.$inferInsert, 'workspaceId'>;

export async function insertCase(db: Db, scope: Scope, row: NewCase) {
  await db.insert(cases).values({ ...row, workspaceId: scope.workspaceId });
  await publishLive(scope, caseNotices(row.id));
}

export async function getCaseByIdempotencyKey(db: Db, scope: Scope, key: string) {
  const rows = await db
    .select()
    .from(cases)
    .where(and(eq(cases.workspaceId, scope.workspaceId), eq(cases.idempotencyKey, key)))
    .limit(1);
  return rows[0];
}

export type CasePatch = Partial<
  Pick<CaseRow, 'state' | 'resolvedBy' | 'resolvedAt' | 'sensitive' | 'queue'>
>;

export async function listQueuedCaseIds(db: Db, scope: Scope) {
  const rows = await db
    .select({ id: cases.id })
    .from(cases)
    .where(and(eq(cases.workspaceId, scope.workspaceId), eq(cases.state, 'queued')))
    .orderBy(cases.createdAt);
  return rows.map((row) => row.id);
}

export async function getCaseById(db: Db, scope: Scope, id: string) {
  const rows = await db
    .select()
    .from(cases)
    .where(and(eq(cases.workspaceId, scope.workspaceId), eq(cases.id, id)))
    .limit(1);
  return rows[0];
}

export async function updateCase(db: Db, scope: Scope, id: string, patch: CasePatch, now: number) {
  await db
    .update(cases)
    .set({ ...patch, updatedAt: now })
    .where(and(eq(cases.workspaceId, scope.workspaceId), eq(cases.id, id)));
  await publishLive(scope, caseNotices(id));
}

export interface CaseListFilter {
  states?: CaseRow['state'][];
  caseType?: string;
  search?: string;
  dueBefore?: number;
  queue?: CaseRow['queue'];
  page: number;
  pageSize: number;
}

export interface CaseListRow {
  row: CaseRow;
  caseTypeKey: string;
  caseTypeName: string;
}

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`);

export async function listCases(db: Db, scope: Scope, filter: CaseListFilter) {
  const term = filter.search ? `%${escapeLike(filter.search)}%` : undefined;
  const where = and(
    eq(cases.workspaceId, scope.workspaceId),
    filter.states?.length ? inArray(cases.state, filter.states) : undefined,
    filter.caseType ? eq(caseTypes.key, filter.caseType) : undefined,
    filter.dueBefore === undefined ? undefined : lt(cases.dueAt, filter.dueBefore),
    filter.queue ? eq(cases.queue, filter.queue) : undefined,
    term
      ? or(
          sql`${cases.id} like ${term} escape '\\'`,
          sql`${cases.externalRef} like ${term} escape '\\'`,
        )
      : undefined,
  );
  const joined = eq(caseTypes.id, cases.caseTypeId);
  const [items, totals] = await Promise.all([
    db
      .select({ row: cases, caseTypeKey: caseTypes.key, caseTypeName: caseTypes.name })
      .from(cases)
      .innerJoin(caseTypes, joined)
      .where(where)
      .orderBy(desc(cases.createdAt), desc(cases.id))
      .limit(filter.pageSize)
      .offset((filter.page - 1) * filter.pageSize),
    db
      .select({ total: sql<number>`count(*)` })
      .from(cases)
      .innerJoin(caseTypes, joined)
      .where(where),
  ]);
  return { items: items as CaseListRow[], total: Number(totals[0]?.total ?? 0) };
}

export async function getCaseWithType(db: Db, scope: Scope, id: string) {
  const rows = await db
    .select({ row: cases, caseTypeKey: caseTypes.key, caseTypeName: caseTypes.name })
    .from(cases)
    .innerJoin(caseTypes, eq(caseTypes.id, cases.caseTypeId))
    .where(and(eq(cases.workspaceId, scope.workspaceId), eq(cases.id, id)))
    .limit(1);
  return rows[0] as CaseListRow | undefined;
}

export async function latestInvestigationsForCases(db: Db, scope: Scope, caseIds: string[]) {
  const latest = new Map<string, typeof investigations.$inferSelect>();
  if (caseIds.length === 0) return latest;
  const rows = await db
    .select()
    .from(investigations)
    .where(
      and(
        eq(investigations.workspaceId, scope.workspaceId),
        inArray(investigations.caseId, caseIds),
      ),
    )
    .orderBy(desc(investigations.attempt));
  for (const row of rows) {
    if (row.caseId && !latest.has(row.caseId)) latest.set(row.caseId, row);
  }
  return latest;
}

export async function actionsWithEvents(db: Db, scope: Scope, caseIds: string[]) {
  if (caseIds.length === 0) return [];
  const actionRows = await db
    .select()
    .from(actions)
    .where(and(eq(actions.workspaceId, scope.workspaceId), inArray(actions.caseId, caseIds)))
    .orderBy(actions.createdAt, actions.id);
  if (actionRows.length === 0) return [];
  const events = await db
    .select()
    .from(actionEvents)
    .where(
      and(
        eq(actionEvents.workspaceId, scope.workspaceId),
        inArray(
          actionEvents.actionId,
          actionRows.map((a) => a.id),
        ),
      ),
    )
    .orderBy(actionEvents.actionId, actionEvents.seq);
  return actionRows.map((action) => ({
    action,
    events: events.filter((event) => event.actionId === action.id),
  }));
}
