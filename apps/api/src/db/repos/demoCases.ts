import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { ClassifiedType } from '@trails/shared';
import type { Db } from '../client';
import { demoCases, disputes, investigations } from '../schema';

export type DemoCaseRow = typeof demoCases.$inferSelect;

export async function listDemoCases(db: Db) {
  return db.select().from(demoCases).orderBy(asc(demoCases.id));
}

export async function listUnconsumedDemoCases(
  db: Db,
  opts: { types?: ClassifiedType[]; limit?: number } = {},
) {
  const filters = [isNull(demoCases.consumedDisputeId)];
  if (opts.types?.length) filters.push(inArray(demoCases.expectedClassifiedType, opts.types));
  const query = db
    .select()
    .from(demoCases)
    .where(and(...filters))
    .orderBy(asc(demoCases.id));
  return opts.limit ? query.limit(opts.limit) : query;
}

export async function markDemoCaseConsumed(db: Db, id: string, disputeId: string) {
  await db.update(demoCases).set({ consumedDisputeId: disputeId }).where(eq(demoCases.id, id));
}

export function demoCaseConsumedUpdate(db: Db, id: string, disputeId: string) {
  return db.update(demoCases).set({ consumedDisputeId: disputeId }).where(eq(demoCases.id, id));
}

export async function countUnconsumedDemoCases(db: Db) {
  const rows = await db
    .select({ id: demoCases.id })
    .from(demoCases)
    .where(isNull(demoCases.consumedDisputeId));
  return rows.length;
}

export async function listDemoEvalRows(db: Db) {
  return db
    .select({
      demoCaseId: demoCases.id,
      reasonCode: demoCases.reasonCode,
      expectedType: demoCases.expectedClassifiedType,
      expectedDisposition: demoCases.expectedDisposition,
      disputeId: disputes.id,
      disputeStatus: disputes.status,
      classifiedType: disputes.classifiedType,
      investigationStatus: investigations.status,
      policyDisposition: investigations.policyDisposition,
      evidenceValid: investigations.evidenceValid,
      profile: investigations.profile,
      model: investigations.model,
      startedAt: investigations.startedAt,
      finishedAt: investigations.finishedAt,
    })
    .from(demoCases)
    .innerJoin(disputes, eq(disputes.id, demoCases.consumedDisputeId))
    .leftJoin(
      investigations,
      and(
        eq(investigations.disputeId, disputes.id),
        eq(
          investigations.attempt,
          sql`(select max(i2.attempt) from investigations i2 where i2.dispute_id = ${disputes.id})`,
        ),
      ),
    )
    .orderBy(asc(demoCases.id));
}
