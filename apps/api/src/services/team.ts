import { ID_PREFIXES, checkRoleChange, type StaffRole, type StaffStatus } from '@trails/shared';
import { generateOneTimePassword, hashPassword } from '../auth/password';
import { runAtomically } from '../db/batch';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { newId } from '../db/ids';
import { accessEventInsert } from '../db/repos/accessEvents';
import {
  countActiveAdmins,
  emailOrStaffIdTakenAcrossWorkspaces,
  getStaffByEmail,
  getStaffById,
  listStaff,
  staffInsert,
  staffRoleUpdate,
  staffStatusUpdate,
  type StaffRow,
} from '../db/repos/staff';
import { HttpError } from '../errors';

export function toStaffMember(row: StaffRow) {
  return {
    id: row.id,
    staff_id: row.staffId,
    name: row.name,
    email: row.email,
    role: row.role,
    status: row.status,
    invited_by: row.invitedBy,
    created_at: row.createdAt,
    last_sign_in_at: row.lastSignInAt,
  };
}

export async function listTeam(db: Db, scope: Scope) {
  return (await listStaff(db, scope)).map(toStaffMember);
}

export async function inviteStaff(
  db: Db,
  scope: Scope,
  actorEmail: string,
  body: { name: string; email: string; staff_id: string; role: StaffRole },
  now: number = Date.now(),
) {
  const taken = await emailOrStaffIdTakenAcrossWorkspaces(db, body.email, body.staff_id);
  if (taken.email) {
    throw new HttpError(409, 'duplicate', 'Someone with that email is already on the team.', {
      field: 'email',
    });
  }
  if (taken.staffId) {
    throw new HttpError(409, 'duplicate', 'That staff ID is already in use.', {
      field: 'staff_id',
    });
  }

  const oneTimePassword = generateOneTimePassword();
  const row: StaffRow = {
    id: newId(ID_PREFIXES.staff, now),
    workspaceId: scope.workspaceId,
    staffId: body.staff_id,
    name: body.name,
    email: body.email,
    role: body.role,
    status: 'invited',
    invitedBy: actorEmail,
    passwordHash: await hashPassword(oneTimePassword),
    mustChangePassword: true,
    mfaResetAt: null,
    createdAt: now,
    lastSignInAt: null,
  };
  try {
    await runAtomically(db, [
      staffInsert(db, scope, row),
      accessEventInsert(db, scope, {
        id: newId(ID_PREFIXES.accessEvent, now),
        actorEmail,
        action: 'invited',
        targetEmail: row.email,
        detail: `Invited as ${row.role}`,
        createdAt: now,
      }),
    ]);
  } catch {
    throw new HttpError(409, 'duplicate', 'That person or staff ID is already on the team.');
  }
  return { ...toStaffMember(row), one_time_password: oneTimePassword };
}

async function loadTarget(db: Db, scope: Scope, id: string) {
  const target = await getStaffById(db, scope, id);
  if (!target) throw new HttpError(404, 'not_found', 'That person is not on the team.');
  return target;
}

async function guard(
  db: Db,
  scope: Scope,
  actorEmail: string,
  target: StaffRow,
  change: { nextRole?: StaffRole; nextStatus?: StaffStatus },
) {
  const actor = await getStaffByEmail(db, scope, actorEmail);
  const error = checkRoleChange({
    actorId: actor?.id ?? actorEmail,
    targetId: target.id,
    targetRole: target.role,
    targetStatus: target.status,
    activeAdminCount: await countActiveAdmins(db, scope),
    ...change,
  });
  if (error === 'self_change') {
    throw new HttpError(409, 'self_change', "You can't change your own role or suspend yourself.");
  }
  if (error === 'last_admin') {
    throw new HttpError(
      409,
      'last_admin',
      'There must be at least one active admin. Make someone else an admin first.',
    );
  }
}

export async function changeRole(
  db: Db,
  scope: Scope,
  actorEmail: string,
  id: string,
  role: StaffRole,
  now: number = Date.now(),
) {
  const target = await loadTarget(db, scope, id);
  if (target.role === role) return toStaffMember(target);
  await guard(db, scope, actorEmail, target, { nextRole: role });

  await runAtomically(db, [
    staffRoleUpdate(db, scope, id, role),
    accessEventInsert(db, scope, {
      id: newId(ID_PREFIXES.accessEvent, now),
      actorEmail,
      action: 'role_changed',
      targetEmail: target.email,
      detail: `${target.role} to ${role}`,
      createdAt: now,
    }),
  ]);
  return toStaffMember({ ...target, role });
}

export async function changeStatus(
  db: Db,
  scope: Scope,
  actorEmail: string,
  id: string,
  status: 'suspended' | 'active',
  now: number = Date.now(),
) {
  const target = await loadTarget(db, scope, id);

  if (status === 'suspended') {
    if (target.status === 'suspended') return toStaffMember(target);
    await guard(db, scope, actorEmail, target, { nextStatus: 'suspended' });
    await runAtomically(db, [
      staffStatusUpdate(db, scope, id, 'suspended'),
      accessEventInsert(db, scope, {
        id: newId(ID_PREFIXES.accessEvent, now),
        actorEmail,
        action: 'suspended',
        targetEmail: target.email,
        detail: null,
        createdAt: now,
      }),
    ]);
    return toStaffMember({ ...target, status: 'suspended' });
  }

  if (target.status !== 'suspended') return toStaffMember(target);
  const restored: StaffStatus = target.lastSignInAt ? 'active' : 'invited';
  await runAtomically(db, [
    staffStatusUpdate(db, scope, id, restored),
    accessEventInsert(db, scope, {
      id: newId(ID_PREFIXES.accessEvent, now),
      actorEmail,
      action: 'reinstated',
      targetEmail: target.email,
      detail: null,
      createdAt: now,
    }),
  ]);
  return toStaffMember({ ...target, status: restored });
}
