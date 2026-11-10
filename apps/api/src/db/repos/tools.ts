import { and, asc, desc, eq } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { toolVersions, tools } from '../schema';

export type ToolRow = typeof tools.$inferSelect;
export type ToolVersionRow = typeof toolVersions.$inferSelect;
export type NewTool = Omit<typeof tools.$inferInsert, 'workspaceId'>;
export type NewToolVersion = Omit<typeof toolVersions.$inferInsert, 'workspaceId'>;

export function toolInsert(db: Db, scope: Scope, row: NewTool) {
  return db.insert(tools).values({ ...row, workspaceId: scope.workspaceId });
}

export function toolVersionInsert(db: Db, scope: Scope, row: NewToolVersion) {
  return db.insert(toolVersions).values({ ...row, workspaceId: scope.workspaceId });
}

export function toolCurrentVersionUpdate(db: Db, scope: Scope, id: string, versionId: string) {
  return db
    .update(tools)
    .set({ currentVersionId: versionId })
    .where(and(eq(tools.workspaceId, scope.workspaceId), eq(tools.id, id)));
}

export async function getToolById(db: Db, scope: Scope, id: string) {
  const rows = await db
    .select()
    .from(tools)
    .where(and(eq(tools.workspaceId, scope.workspaceId), eq(tools.id, id)))
    .limit(1);
  return rows[0];
}

export async function getToolByName(db: Db, scope: Scope, name: string) {
  const rows = await db
    .select()
    .from(tools)
    .where(and(eq(tools.workspaceId, scope.workspaceId), eq(tools.name, name)))
    .limit(1);
  return rows[0];
}

export async function listTools(db: Db, scope: Scope) {
  return db
    .select()
    .from(tools)
    .where(eq(tools.workspaceId, scope.workspaceId))
    .orderBy(asc(tools.name));
}

export async function listToolVersions(db: Db, scope: Scope, toolId: string) {
  return db
    .select()
    .from(toolVersions)
    .where(and(eq(toolVersions.workspaceId, scope.workspaceId), eq(toolVersions.toolId, toolId)))
    .orderBy(desc(toolVersions.version));
}

export async function getToolVersionById(db: Db, scope: Scope, id: string) {
  const rows = await db
    .select()
    .from(toolVersions)
    .where(and(eq(toolVersions.workspaceId, scope.workspaceId), eq(toolVersions.id, id)))
    .limit(1);
  return rows[0];
}
