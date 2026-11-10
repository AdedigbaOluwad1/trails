import { and, asc, desc, eq, gt } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { agentSteps } from '../schema';

export type NewAgentStep = Omit<typeof agentSteps.$inferInsert, 'workspaceId'>;
export type AgentStepRow = typeof agentSteps.$inferSelect;

export async function insertStep(db: Db, scope: Scope, row: NewAgentStep) {
  await db.insert(agentSteps).values({ ...row, workspaceId: scope.workspaceId });
}

export async function listSteps(db: Db, scope: Scope, investigationId: string, afterSeq = 0) {
  return db
    .select()
    .from(agentSteps)
    .where(
      and(
        eq(agentSteps.workspaceId, scope.workspaceId),
        eq(agentSteps.investigationId, investigationId),
        gt(agentSteps.seq, afterSeq),
      ),
    )
    .orderBy(asc(agentSteps.seq));
}

export async function getLastStep(db: Db, scope: Scope, investigationId: string) {
  const rows = await db
    .select()
    .from(agentSteps)
    .where(
      and(
        eq(agentSteps.workspaceId, scope.workspaceId),
        eq(agentSteps.investigationId, investigationId),
      ),
    )
    .orderBy(desc(agentSteps.seq))
    .limit(1);
  return rows[0];
}
