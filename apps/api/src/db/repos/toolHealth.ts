import { and, desc, eq, inArray, lt } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { toolChecks, toolHealth } from '../schema';

export type ToolHealthRow = typeof toolHealth.$inferSelect;
export type ToolCheckRow = typeof toolChecks.$inferSelect;
export type NewToolCheck = Omit<typeof toolChecks.$inferInsert, 'workspaceId'>;

export const KEPT_CHECKS = 100;

export async function getToolHealth(db: Db, scope: Scope, toolId: string) {
  const rows = await db
    .select()
    .from(toolHealth)
    .where(and(eq(toolHealth.workspaceId, scope.workspaceId), eq(toolHealth.toolId, toolId)))
    .limit(1);
  return rows[0];
}

export async function listToolHealth(db: Db, scope: Scope, toolIds: string[]) {
  if (toolIds.length === 0) return [];
  return db
    .select()
    .from(toolHealth)
    .where(and(eq(toolHealth.workspaceId, scope.workspaceId), inArray(toolHealth.toolId, toolIds)));
}

export async function listAllToolHealth(db: Db, scope: Scope) {
  return db.select().from(toolHealth).where(eq(toolHealth.workspaceId, scope.workspaceId));
}

export function toolHealthUpsert(db: Db, scope: Scope, row: Omit<ToolHealthRow, 'workspaceId'>) {
  const values = { ...row, workspaceId: scope.workspaceId };
  return db
    .insert(toolHealth)
    .values(values)
    .onConflictDoUpdate({ target: toolHealth.toolId, set: values });
}

export function toolCheckInsert(db: Db, scope: Scope, row: NewToolCheck) {
  return db.insert(toolChecks).values({ ...row, workspaceId: scope.workspaceId });
}

export async function listToolChecks(db: Db, scope: Scope, toolId: string, limit = KEPT_CHECKS) {
  return db
    .select()
    .from(toolChecks)
    .where(and(eq(toolChecks.workspaceId, scope.workspaceId), eq(toolChecks.toolId, toolId)))
    .orderBy(desc(toolChecks.checkedAt), desc(toolChecks.id))
    .limit(limit);
}

export async function pruneToolChecks(db: Db, scope: Scope, toolId: string) {
  const kept = await listToolChecks(db, scope, toolId, KEPT_CHECKS);
  const oldest = kept[KEPT_CHECKS - 1];
  if (!oldest) return;
  await db
    .delete(toolChecks)
    .where(
      and(
        eq(toolChecks.workspaceId, scope.workspaceId),
        eq(toolChecks.toolId, toolId),
        lt(toolChecks.checkedAt, oldest.checkedAt),
      ),
    );
}
