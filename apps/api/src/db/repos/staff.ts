import { and, asc, count, eq, or } from 'drizzle-orm';
import type { StaffRole, StaffStatus } from '@trails/shared';
import type { Db } from '../client';
import { accessEvents, staff } from '../schema';

export type StaffRow = typeof staff.$inferSelect;
export type NewStaff = typeof staff.$inferInsert;
export type NewAccessEvent = typeof accessEvents.$inferInsert;
export type AccessEventRow = typeof accessEvents.$inferSelect;

const STATUS_ORDER = ['active', 'invited', 'suspended'] as const;

export async function listStaff(db: Db) {
  const rows = await db.select().from(staff).orderBy(asc(staff.name));
  return rows.sort(
    (a, b) =>
      STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
      a.name.localeCompare(b.name),
  );
}

export async function countStaff(db: Db) {
  const rows = await db.select({ total: count() }).from(staff);
  return rows[0]?.total ?? 0;
}

export async function countActiveAdmins(db: Db) {
  const rows = await db
    .select({ total: count() })
    .from(staff)
    .where(and(eq(staff.role, 'admin'), eq(staff.status, 'active')));
  return rows[0]?.total ?? 0;
}

export async function getStaffById(db: Db, id: string) {
  const rows = await db.select().from(staff).where(eq(staff.id, id)).limit(1);
  return rows[0];
}

export async function getStaffByEmail(db: Db, email: string) {
  const rows = await db.select().from(staff).where(eq(staff.email, email.toLowerCase())).limit(1);
  return rows[0];
}

export async function getStaffByIdentity(db: Db, identity: string) {
  const value = identity.trim().toLowerCase();
  const rows = await db
    .select()
    .from(staff)
    .where(or(eq(staff.email, value), eq(staff.staffId, value)))
    .limit(1);
  return rows[0];
}

export async function emailOrStaffIdTaken(db: Db, email: string, staffId: string) {
  const rows = await db
    .select({ email: staff.email, staffId: staff.staffId })
    .from(staff)
    .where(or(eq(staff.email, email.toLowerCase()), eq(staff.staffId, staffId)));
  return {
    email: rows.some((row) => row.email === email.toLowerCase()),
    staffId: rows.some((row) => row.staffId === staffId),
  };
}

export function staffInsert(db: Db, row: NewStaff) {
  return db.insert(staff).values(row);
}

export function staffRoleUpdate(db: Db, id: string, role: StaffRole) {
  return db.update(staff).set({ role }).where(eq(staff.id, id));
}

export function staffStatusUpdate(db: Db, id: string, status: StaffStatus) {
  return db.update(staff).set({ status }).where(eq(staff.id, id));
}

export function staffSignInUpdate(
  db: Db,
  id: string,
  update: { lastSignInAt: number; status?: StaffStatus },
) {
  return db
    .update(staff)
    .set({
      lastSignInAt: update.lastSignInAt,
      ...(update.status ? { status: update.status } : {}),
    })
    .where(eq(staff.id, id));
}
