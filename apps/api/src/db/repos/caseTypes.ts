import { and, asc, desc, eq, notInArray, sql } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { caseTypeVersions, caseTypes, cases } from '../schema';

export type CaseTypeRow = typeof caseTypes.$inferSelect;
export type CaseTypeVersionRow = typeof caseTypeVersions.$inferSelect;
export type NewCaseType = Omit<typeof caseTypes.$inferInsert, 'workspaceId'>;
export type NewCaseTypeVersion = Omit<typeof caseTypeVersions.$inferInsert, 'workspaceId'>;

const CLOSED_STATES = ['resolved', 'rejected', 'escalated', 'failed'] as const;

export function caseTypeInsert(db: Db, scope: Scope, row: NewCaseType) {
  return db.insert(caseTypes).values({ ...row, workspaceId: scope.workspaceId });
}

export function caseTypeVersionInsert(db: Db, scope: Scope, row: NewCaseTypeVersion) {
  return db.insert(caseTypeVersions).values({ ...row, workspaceId: scope.workspaceId });
}

export function caseTypeCurrentVersionUpdate(
  db: Db,
  scope: Scope,
  id: string,
  versionId: string,
  name: string,
) {
  return db
    .update(caseTypes)
    .set({ currentVersionId: versionId, name })
    .where(and(eq(caseTypes.workspaceId, scope.workspaceId), eq(caseTypes.id, id)));
}

export async function getCaseTypeById(db: Db, scope: Scope, id: string) {
  const rows = await db
    .select()
    .from(caseTypes)
    .where(and(eq(caseTypes.workspaceId, scope.workspaceId), eq(caseTypes.id, id)))
    .limit(1);
  return rows[0];
}

export async function getCaseTypeByKey(db: Db, scope: Scope, key: string) {
  const rows = await db
    .select()
    .from(caseTypes)
    .where(and(eq(caseTypes.workspaceId, scope.workspaceId), eq(caseTypes.key, key)))
    .limit(1);
  return rows[0];
}

export async function listCaseTypes(db: Db, scope: Scope) {
  return db
    .select()
    .from(caseTypes)
    .where(eq(caseTypes.workspaceId, scope.workspaceId))
    .orderBy(asc(caseTypes.name));
}

export async function listCaseTypeVersions(db: Db, scope: Scope, caseTypeId: string) {
  return db
    .select()
    .from(caseTypeVersions)
    .where(
      and(
        eq(caseTypeVersions.workspaceId, scope.workspaceId),
        eq(caseTypeVersions.caseTypeId, caseTypeId),
      ),
    )
    .orderBy(desc(caseTypeVersions.version));
}

export async function getCaseTypeVersionById(db: Db, scope: Scope, id: string) {
  const rows = await db
    .select()
    .from(caseTypeVersions)
    .where(and(eq(caseTypeVersions.workspaceId, scope.workspaceId), eq(caseTypeVersions.id, id)))
    .limit(1);
  return rows[0];
}

export async function countOpenCases(db: Db, scope: Scope, caseTypeId: string) {
  const rows = await db
    .select({ total: sql<number>`count(*)` })
    .from(cases)
    .where(
      and(
        eq(cases.workspaceId, scope.workspaceId),
        eq(cases.caseTypeId, caseTypeId),
        notInArray(cases.state, [...CLOSED_STATES]),
      ),
    );
  return Number(rows[0]?.total ?? 0);
}
