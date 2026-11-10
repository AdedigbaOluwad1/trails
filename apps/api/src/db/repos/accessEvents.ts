import { count, desc } from 'drizzle-orm';
import type { Db } from '../client';
import { accessEvents } from '../schema';

export function accessEventInsert(db: Db, row: typeof accessEvents.$inferInsert) {
  return db.insert(accessEvents).values(row);
}

export async function listAccessEvents(db: Db, page: number, pageSize: number) {
  const size = Math.min(100, Math.max(1, pageSize));
  const current = Math.max(1, page);
  const [items, total] = await Promise.all([
    db
      .select()
      .from(accessEvents)
      .orderBy(desc(accessEvents.createdAt), desc(accessEvents.id))
      .limit(size)
      .offset((current - 1) * size),
    db.select({ total: count() }).from(accessEvents),
  ]);
  return { items, total: total[0]?.total ?? 0, page: current, pageSize: size };
}
