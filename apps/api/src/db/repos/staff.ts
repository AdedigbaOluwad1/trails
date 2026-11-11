import { and, asc, count, eq, or } from 'drizzle-orm';
import type { StaffRole, StaffStatus } from '@trails/shared';
import type { Db } from '../client';
import type { Scope } from '../scope';
import { accessEvents, staff } from '../schema';

export type StaffRow = typeof staff.$inferSelect;
export type NewStaff = Omit<typeof staff.$inferInsert, 'workspaceId'>;
export type NewAccessEvent = typeof accessEvents.$inferInsert;
export type AccessEventRow = typeof accessEvents.$inferSelect;

const STATUS_ORDER = ['active', 'invited', 'suspended'] as const;

export async function listStaff(db: Db, scope: Scope) {
  const rows = await db
    .select()
    .from(staff)
    .where(eq(staff.workspaceId, scope.workspaceId))
    .orderBy(asc(staff.name));
  return rows.sort(
    (a, b) =>
      STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
      a.name.localeCompare(b.name),
  );
}

export async function countStaff(db: Db, scope: Scope) {
  const rows = await db
    .select({ total: count() })
    .from(staff)
    .where(eq(staff.workspaceId, scope.workspaceId));
  return rows[0]?.total ?? 0;
}

export async function countActiveAdmins(db: Db, scope: Scope) {
  const rows = await db
    .select({ total: count() })
    .from(staff)
    .where(
      and(
        eq(staff.workspaceId, scope.workspaceId),
        eq(staff.role, 'admin'),
        eq(staff.status, 'active'),
      ),
    );
  return rows[0]?.total ?? 0;
}

export async function getStaffById(db: Db, scope: Scope, id: string) {
  const rows = await db
    .select()
    .from(staff)
    .where(and(eq(staff.workspaceId, scope.workspaceId), eq(staff.id, id)))
    .limit(1);
  return rows[0];
}

export async function getStaffByEmail(db: Db, scope: Scope, email: string) {
  const rows = await db
    .select()
    .from(staff)
    .where(and(eq(staff.workspaceId, scope.workspaceId), eq(staff.email, email.toLowerCase())))
    .limit(1);
  return rows[0];
}

export async function findStaffByEmailAcrossWorkspaces(db: Db, email: string) {
  const rows = await db.select().from(staff).where(eq(staff.email, email.toLowerCase())).limit(1);
  return rows[0];
}

export async function findStaffByIdentityAcrossWorkspaces(db: Db, identity: string) {
  const value = identity.trim().toLowerCase();
  const rows = await db
    .select()
    .from(staff)
    .where(or(eq(staff.email, value), eq(staff.staffId, value)))
    .limit(1);
  return rows[0];
}

export async function emailOrStaffIdTakenAcrossWorkspaces(db: Db, email: string, staffId: string) {
  const rows = await db
    .select({ email: staff.email, staffId: staff.staffId })
    .from(staff)
    .where(or(eq(staff.email, email.toLowerCase()), eq(staff.staffId, staffId)));
  return {
    email: rows.some((row) => row.email === email.toLowerCase()),
    staffId: rows.some((row) => row.staffId === staffId),
  };
}

export function staffInsert(db: Db, scope: Scope, row: NewStaff) {
  return db.insert(staff).values({ ...row, workspaceId: scope.workspaceId });
}

export function staffPasswordUpdate(
  db: Db,
  scope: Scope,
  id: string,
  passwordHash: string,
  mustChangePassword: boolean,
) {
  return db
    .update(staff)
    .set({ passwordHash, mustChangePassword })
    .where(and(eq(staff.workspaceId, scope.workspaceId), eq(staff.id, id)));
}

export function staffRoleUpdate(db: Db, scope: Scope, id: string, role: StaffRole) {
  return db
    .update(staff)
    .set({ role })
    .where(and(eq(staff.workspaceId, scope.workspaceId), eq(staff.id, id)));
}

export function staffStatusUpdate(db: Db, scope: Scope, id: string, status: StaffStatus) {
  return db
    .update(staff)
    .set({ status })
    .where(and(eq(staff.workspaceId, scope.workspaceId), eq(staff.id, id)));
}

export function staffSignInUpdate(
  db: Db,
  scope: Scope,
  id: string,
  update: { lastSignInAt: number; status?: StaffStatus },
) {
  return db
    .update(staff)
    .set({
      lastSignInAt: update.lastSignInAt,
      ...(update.status ? { status: update.status } : {}),
    })
    .where(and(eq(staff.workspaceId, scope.workspaceId), eq(staff.id, id)));
}

export function staffMfaResetUpdate(db: Db, scope: Scope, id: string, now: number) {
  return db
    .update(staff)
    .set({ mfaResetAt: now })
    .where(and(eq(staff.workspaceId, scope.workspaceId), eq(staff.id, id)));
}
