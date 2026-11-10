import { and, eq } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { cases } from '../schema';

export type CaseRow = typeof cases.$inferSelect;
export type NewCase = Omit<typeof cases.$inferInsert, 'workspaceId'>;

export async function insertCase(db: Db, scope: Scope, row: NewCase) {
  await db.insert(cases).values({ ...row, workspaceId: scope.workspaceId });
}

export async function getCaseByIdempotencyKey(db: Db, scope: Scope, key: string) {
  const rows = await db
    .select()
    .from(cases)
    .where(and(eq(cases.workspaceId, scope.workspaceId), eq(cases.idempotencyKey, key)))
    .limit(1);
  return rows[0];
}

export type CasePatch = Partial<Pick<CaseRow, 'state' | 'resolvedBy' | 'resolvedAt'>>;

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
}
