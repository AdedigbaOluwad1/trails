import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { apiKeys } from '../schema';

export type ApiKeyRow = typeof apiKeys.$inferSelect;
export type NewApiKey = Omit<typeof apiKeys.$inferInsert, 'workspaceId'>;

export async function insertApiKey(db: Db, scope: Scope, row: NewApiKey) {
  await db.insert(apiKeys).values({ ...row, workspaceId: scope.workspaceId });
}

export async function listApiKeys(db: Db, scope: Scope) {
  return db
    .select()
    .from(apiKeys)
    .where(eq(apiKeys.workspaceId, scope.workspaceId))
    .orderBy(desc(apiKeys.createdAt));
}

export async function getApiKeyById(db: Db, scope: Scope, id: string) {
  const rows = await db
    .select()
    .from(apiKeys)
    .where(and(eq(apiKeys.workspaceId, scope.workspaceId), eq(apiKeys.id, id)))
    .limit(1);
  return rows[0];
}

export async function findActiveApiKeyByHashAcrossWorkspaces(db: Db, keyHash: string) {
  const rows = await db
    .select()
    .from(apiKeys)
    .where(and(eq(apiKeys.keyHash, keyHash), isNull(apiKeys.revokedAt)))
    .limit(1);
  return rows[0];
}

export async function revokeApiKey(db: Db, scope: Scope, id: string, at: number) {
  await db
    .update(apiKeys)
    .set({ revokedAt: at })
    .where(and(eq(apiKeys.workspaceId, scope.workspaceId), eq(apiKeys.id, id)));
}

export async function touchApiKey(db: Db, scope: Scope, id: string, at: number) {
  await db
    .update(apiKeys)
    .set({ lastUsedAt: at })
    .where(and(eq(apiKeys.workspaceId, scope.workspaceId), eq(apiKeys.id, id)));
}
