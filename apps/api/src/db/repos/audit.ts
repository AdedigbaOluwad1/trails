import { and, count, desc, eq, isNotNull } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { analystActions, investigations } from '../schema';

function window(page: number, pageSize: number) {
  const size = Math.min(100, Math.max(1, pageSize));
  const current = Math.max(1, page);
  return { page: current, pageSize: size, offset: (current - 1) * size };
}

export async function listInvestigationAudit(db: Db, scope: Scope, page: number, pageSize: number) {
  const w = window(page, pageSize);
  const dispute = and(
    eq(investigations.workspaceId, scope.workspaceId),
    isNotNull(investigations.disputeId),
  );
  const [items, total] = await Promise.all([
    db
      .select({
        id: investigations.id,
        disputeId: investigations.disputeId,
        model: investigations.model,
        profile: investigations.profile,
        status: investigations.status,
        stepsCount: investigations.stepsCount,
        startedAt: investigations.startedAt,
        finishedAt: investigations.finishedAt,
      })
      .from(investigations)
      .where(dispute)
      .orderBy(desc(investigations.startedAt), desc(investigations.id))
      .limit(w.pageSize)
      .offset(w.offset),
    db.select({ total: count() }).from(investigations).where(dispute),
  ]);
  return { items, total: total[0]?.total ?? 0, page: w.page, pageSize: w.pageSize };
}

export async function listActionAudit(db: Db, scope: Scope, page: number, pageSize: number) {
  const w = window(page, pageSize);
  const [items, total] = await Promise.all([
    db
      .select()
      .from(analystActions)
      .where(eq(analystActions.workspaceId, scope.workspaceId))
      .orderBy(desc(analystActions.createdAt), desc(analystActions.id))
      .limit(w.pageSize)
      .offset(w.offset),
    db
      .select({ total: count() })
      .from(analystActions)
      .where(eq(analystActions.workspaceId, scope.workspaceId)),
  ]);
  return { items, total: total[0]?.total ?? 0, page: w.page, pageSize: w.pageSize };
}
