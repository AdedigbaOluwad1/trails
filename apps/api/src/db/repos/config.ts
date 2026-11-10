import { eq } from 'drizzle-orm';
import type { Db } from '../client';
import { config } from '../schema';

export async function listConfigRows(db: Db) {
  return db.select().from(config);
}

export async function upsertConfigRow(
  db: Db,
  row: { key: string; valueJson: string; updatedAt: number; updatedBy: string },
) {
  await db
    .insert(config)
    .values(row)
    .onConflictDoUpdate({
      target: config.key,
      set: { valueJson: row.valueJson, updatedAt: row.updatedAt, updatedBy: row.updatedBy },
    });
}

export async function getConfigRow(db: Db, key: string) {
  const rows = await db.select().from(config).where(eq(config.key, key)).limit(1);
  return rows[0];
}
