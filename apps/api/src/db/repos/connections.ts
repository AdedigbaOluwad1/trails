import { and, asc, eq, sql } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { connections, toolVersions, tools } from '../schema';

export type ConnectionRow = typeof connections.$inferSelect;
export type NewConnection = Omit<typeof connections.$inferInsert, 'workspaceId'>;
export type ConnectionPatch = Partial<
  Pick<
    ConnectionRow,
    | 'name'
    | 'baseUrl'
    | 'testPath'
    | 'allowedHostsJson'
    | 'authHeaderName'
    | 'secretCiphertext'
    | 'secretIv'
    | 'secretUpdatedAt'
    | 'updatedAt'
  >
>;

export async function insertConnection(db: Db, scope: Scope, row: NewConnection) {
  await db.insert(connections).values({ ...row, workspaceId: scope.workspaceId });
}

export async function listConnections(db: Db, scope: Scope) {
  return db
    .select()
    .from(connections)
    .where(eq(connections.workspaceId, scope.workspaceId))
    .orderBy(asc(connections.name));
}

export async function getConnectionById(db: Db, scope: Scope, id: string) {
  const rows = await db
    .select()
    .from(connections)
    .where(and(eq(connections.workspaceId, scope.workspaceId), eq(connections.id, id)))
    .limit(1);
  return rows[0];
}

export async function getConnectionByName(db: Db, scope: Scope, name: string) {
  const rows = await db
    .select()
    .from(connections)
    .where(and(eq(connections.workspaceId, scope.workspaceId), eq(connections.name, name)))
    .limit(1);
  return rows[0];
}

export async function updateConnection(db: Db, scope: Scope, id: string, patch: ConnectionPatch) {
  await db
    .update(connections)
    .set(patch)
    .where(and(eq(connections.workspaceId, scope.workspaceId), eq(connections.id, id)));
}

export async function countToolsUsingConnection(db: Db, scope: Scope, name: string) {
  const rows = await db
    .select({ total: sql<number>`count(*)` })
    .from(tools)
    .innerJoin(toolVersions, eq(toolVersions.id, tools.currentVersionId))
    .where(
      and(
        eq(tools.workspaceId, scope.workspaceId),
        eq(tools.status, 'active'),
        sql`json_extract(${toolVersions.definitionJson}, '$.connection') = ${name}`,
      ),
    );
  return Number(rows[0]?.total ?? 0);
}

export async function countToolVersionsReferencing(db: Db, scope: Scope, name: string) {
  const rows = await db
    .select({ total: sql<number>`count(*)` })
    .from(toolVersions)
    .where(
      and(
        eq(toolVersions.workspaceId, scope.workspaceId),
        sql`json_extract(${toolVersions.definitionJson}, '$.connection') = ${name}`,
      ),
    );
  return Number(rows[0]?.total ?? 0);
}

export async function deleteConnectionRow(db: Db, scope: Scope, id: string) {
  await db
    .delete(connections)
    .where(and(eq(connections.workspaceId, scope.workspaceId), eq(connections.id, id)));
}
