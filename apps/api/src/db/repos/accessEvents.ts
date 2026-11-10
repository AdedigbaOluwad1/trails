import { count, desc, eq } from 'drizzle-orm';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { accessEvents } from '../schema';

export function accessEventInsert(
  db: Db,
  scope: Scope,
  row: Omit<typeof accessEvents.$inferInsert, 'workspaceId'>,
) {
  return db.insert(accessEvents).values({ ...row, workspaceId: scope.workspaceId });
}

export async function listAccessEvents(db: Db, scope: Scope, page: number, pageSize: number) {
  const size = Math.min(100, Math.max(1, pageSize));
  const current = Math.max(1, page);
  const [items, total] = await Promise.all([
    db
      .select()
      .from(accessEvents)
      .where(eq(accessEvents.workspaceId, scope.workspaceId))
      .orderBy(desc(accessEvents.createdAt), desc(accessEvents.id))
      .limit(size)
      .offset((current - 1) * size),
    db
      .select({ total: count() })
      .from(accessEvents)
      .where(eq(accessEvents.workspaceId, scope.workspaceId)),
  ]);
  return { items, total: total[0]?.total ?? 0, page: current, pageSize: size };
}
