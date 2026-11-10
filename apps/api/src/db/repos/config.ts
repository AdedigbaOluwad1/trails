import { and, eq } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { config } from '../schema';

export async function listConfigRows(db: Db, scope: Scope) {
  return db.select().from(config).where(eq(config.workspaceId, scope.workspaceId));
}

export async function upsertConfigRow(
  db: Db,
  scope: Scope,
  row: { key: string; valueJson: string; updatedAt: number; updatedBy: string },
) {
  await db
    .insert(config)
    .values({ ...row, workspaceId: scope.workspaceId })
    .onConflictDoUpdate({
      target: [config.workspaceId, config.key],
      set: { valueJson: row.valueJson, updatedAt: row.updatedAt, updatedBy: row.updatedBy },
    });
}

export async function getConfigRow(db: Db, scope: Scope, key: string) {
  const rows = await db
    .select()
    .from(config)
    .where(and(eq(config.workspaceId, scope.workspaceId), eq(config.key, key)))
    .limit(1);
  return rows[0];
}
