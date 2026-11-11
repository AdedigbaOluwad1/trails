import { and, eq } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { safetyProposals, workspaces } from '../schema';

export type WorkspaceRow = typeof workspaces.$inferSelect;
export type SafetyProposalRow = typeof safetyProposals.$inferSelect;
export type NewSafetyProposal = Omit<typeof safetyProposals.$inferInsert, 'workspaceId'>;
export type SafetyPatch = Partial<
  Pick<
    WorkspaceRow,
    | 'shadowMode'
    | 'killSwitch'
    | 'autoResolveEnabled'
    | 'autoExecuteEnabled'
    | 'dailyAmountCapMinor'
    | 'dailyActionLimit'
  >
>;

export async function getWorkspace(db: Db, scope: Scope) {
  const rows = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, scope.workspaceId))
    .limit(1);
  return rows[0];
}

export function workspaceSafetyUpdate(db: Db, scope: Scope, patch: SafetyPatch, now: number) {
  return db
    .update(workspaces)
    .set({ ...patch, updatedAt: now })
    .where(eq(workspaces.id, scope.workspaceId));
}

export async function listPendingSafetyProposals(db: Db, scope: Scope) {
  return db
    .select()
    .from(safetyProposals)
    .where(
      and(
        eq(safetyProposals.workspaceId, scope.workspaceId),
        eq(safetyProposals.status, 'pending'),
      ),
    )
    .orderBy(safetyProposals.proposedAt);
}

export async function getSafetyProposal(db: Db, scope: Scope, id: string) {
  const rows = await db
    .select()
    .from(safetyProposals)
    .where(and(eq(safetyProposals.workspaceId, scope.workspaceId), eq(safetyProposals.id, id)))
    .limit(1);
  return rows[0];
}

export function safetyProposalInsert(db: Db, scope: Scope, row: NewSafetyProposal) {
  return db.insert(safetyProposals).values({ ...row, workspaceId: scope.workspaceId });
}

export function safetyProposalResolve(
  db: Db,
  scope: Scope,
  id: string,
  resolution: { status: 'confirmed' | 'cancelled'; resolvedBy: string; resolvedAt: number },
) {
  return db
    .update(safetyProposals)
    .set(resolution)
    .where(and(eq(safetyProposals.workspaceId, scope.workspaceId), eq(safetyProposals.id, id)));
}
