import { desc, eq } from 'drizzle-orm';
import type { Db } from '../client';
import { investigations } from '../schema';

export type NewInvestigation = typeof investigations.$inferInsert;
export type InvestigationRow = typeof investigations.$inferSelect;
export type InvestigationPatch = Partial<Omit<NewInvestigation, 'id' | 'disputeId' | 'attempt'>>;

export async function insertInvestigation(db: Db, row: NewInvestigation) {
  await db.insert(investigations).values(row);
}

export async function getInvestigationById(db: Db, id: string) {
  const rows = await db.select().from(investigations).where(eq(investigations.id, id)).limit(1);
  return rows[0];
}

export async function getLatestInvestigation(db: Db, disputeId: string) {
  const rows = await db
    .select()
    .from(investigations)
    .where(eq(investigations.disputeId, disputeId))
    .orderBy(desc(investigations.attempt))
    .limit(1);
  return rows[0];
}

export async function nextAttempt(db: Db, disputeId: string) {
  const latest = await getLatestInvestigation(db, disputeId);
  return (latest?.attempt ?? 0) + 1;
}

export async function updateInvestigation(db: Db, id: string, patch: InvestigationPatch) {
  await db.update(investigations).set(patch).where(eq(investigations.id, id));
}

export function customerMessageUpdate(db: Db, investigationId: string, message: string) {
  return db
    .update(investigations)
    .set({ customerMessage: message })
    .where(eq(investigations.id, investigationId));
}
