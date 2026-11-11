import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { breakGlassGrants } from '../schema';

export type BreakGlassRow = typeof breakGlassGrants.$inferSelect;
export type NewBreakGlass = Omit<typeof breakGlassGrants.$inferInsert, 'workspaceId'>;

export async function listBreakGlassGrants(db: Db, scope: Scope) {
  return db
    .select()
    .from(breakGlassGrants)
    .where(eq(breakGlassGrants.workspaceId, scope.workspaceId))
    .orderBy(desc(breakGlassGrants.createdAt), desc(breakGlassGrants.id));
}

export async function getBreakGlassGrant(db: Db, scope: Scope, id: string) {
  const rows = await db
    .select()
    .from(breakGlassGrants)
    .where(and(eq(breakGlassGrants.workspaceId, scope.workspaceId), eq(breakGlassGrants.id, id)))
    .limit(1);
  return rows[0];
}

export async function insertBreakGlassGrant(db: Db, scope: Scope, row: NewBreakGlass) {
  await db.insert(breakGlassGrants).values({ ...row, workspaceId: scope.workspaceId });
}

export async function revokeBreakGlassGrant(db: Db, scope: Scope, id: string, revokedAt: number) {
  await db
    .update(breakGlassGrants)
    .set({ revokedAt })
    .where(and(eq(breakGlassGrants.workspaceId, scope.workspaceId), eq(breakGlassGrants.id, id)));
}

export async function getBreakGlassGrantAcrossWorkspaces(db: Db, id: string) {
  const rows = await db.select().from(breakGlassGrants).where(eq(breakGlassGrants.id, id)).limit(1);
  return rows[0];
}
