import { and, asc, desc, eq, gt } from 'drizzle-orm';
import type { Db } from '../client';
import { agentSteps } from '../schema';

export type NewAgentStep = typeof agentSteps.$inferInsert;
export type AgentStepRow = typeof agentSteps.$inferSelect;

export async function insertStep(db: Db, row: NewAgentStep) {
  await db.insert(agentSteps).values(row);
}

export async function listSteps(db: Db, investigationId: string, afterSeq = 0) {
  return db
    .select()
    .from(agentSteps)
    .where(and(eq(agentSteps.investigationId, investigationId), gt(agentSteps.seq, afterSeq)))
    .orderBy(asc(agentSteps.seq));
}

export async function getLastStep(db: Db, investigationId: string) {
  const rows = await db
    .select()
    .from(agentSteps)
    .where(eq(agentSteps.investigationId, investigationId))
    .orderBy(desc(agentSteps.seq))
    .limit(1);
  return rows[0];
}
