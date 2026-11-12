import { and, count, desc, eq, isNotNull } from 'drizzle-orm';
import { listAnalystActionRows } from './insights';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { investigations } from '../schema';

function window(page: number, pageSize: number) {
  const size = Math.min(100, Math.max(1, pageSize));
  const current = Math.max(1, page);
  return { page: current, pageSize: size, offset: (current - 1) * size };
}

export async function listInvestigationAudit(db: Db, scope: Scope, page: number, pageSize: number) {
  const w = window(page, pageSize);
  const forCases = and(
    eq(investigations.workspaceId, scope.workspaceId),
    isNotNull(investigations.caseId),
  );
  const [items, total] = await Promise.all([
    db
      .select({
        id: investigations.id,
        caseId: investigations.caseId,
        model: investigations.model,
        profile: investigations.profile,
        status: investigations.status,
        stepsCount: investigations.stepsCount,
        startedAt: investigations.startedAt,
        finishedAt: investigations.finishedAt,
      })
      .from(investigations)
      .where(forCases)
      .orderBy(desc(investigations.startedAt), desc(investigations.id))
      .limit(w.pageSize)
      .offset(w.offset),
    db.select({ total: count() }).from(investigations).where(forCases),
  ]);
  return { items, total: total[0]?.total ?? 0, page: w.page, pageSize: w.pageSize };
}

const ACTION_AUDIT_WINDOW = 2000;

export async function listActionAudit(db: Db, scope: Scope, page: number, pageSize: number) {
  const w = window(page, pageSize);
  const rows = await listAnalystActionRows(db, scope, 0, ACTION_AUDIT_WINDOW);
  return {
    items: rows.slice(w.offset, w.offset + w.pageSize),
    total: rows.length,
    page: w.page,
    pageSize: w.pageSize,
  };
}
