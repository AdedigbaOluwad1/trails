import { ID_PREFIXES } from '@trails/shared';
import { eq } from 'drizzle-orm';
import { sessionCredential } from '../auth/adminSession';
import { generateOneTimePassword, hashPassword, verifyPassword } from '../auth/password';
import { runAtomically } from '../db/batch';
import type { Db } from '../db/client';
import { newId } from '../db/ids';
import { accessEventInsert } from '../db/repos/accessEvents';
import {
  findStaffByEmailAcrossWorkspaces,
  getStaffById,
  staffPasswordUpdate,
} from '../db/repos/staff';
import { scopeFor, type Scope } from '../db/scope';
import { platformOperators } from '../db/schema';
import { HttpError } from '../errors';
import type { AuthUser } from '../types';

export const MIN_PASSWORD_LENGTH = 10;

async function staffCredential(db: Db, email: string) {
  const member = await findStaffByEmailAcrossWorkspaces(db, email);
  return member?.passwordHash
    ? sessionCredential(member.passwordHash, member.mfaResetAt)
    : undefined;
}

export async function credentialHashOf(db: Db, user: AuthUser): Promise<string> {
  const hash =
    user.plane === 'platform'
      ? (
          await db
            .select()
            .from(platformOperators)
            .where(eq(platformOperators.email, user.email))
            .limit(1)
        )[0]?.passwordHash
      : await staffCredential(db, user.email);
  if (!hash) throw new HttpError(401, 'unauthorized', 'Authentication required');
  return hash;
}

export async function changeOwnPassword(
  db: Db,
  user: AuthUser,
  input: { current_password: string; new_password: string },
  now: number = Date.now(),
): Promise<string> {
  if (input.new_password === input.current_password) {
    throw new HttpError(400, 'validation_error', 'Choose a password you have not used before.');
  }
  const wrong = new HttpError(401, 'invalid_credentials', 'Your current password is wrong.');
  const nextHash = await hashPassword(input.new_password);

  if (user.plane === 'platform') {
    const rows = await db
      .select()
      .from(platformOperators)
      .where(eq(platformOperators.email, user.email))
      .limit(1);
    const operator = rows[0];
    if (!operator || !(await verifyPassword(input.current_password, operator.passwordHash))) {
      throw wrong;
    }
    await db
      .update(platformOperators)
      .set({ passwordHash: nextHash })
      .where(eq(platformOperators.id, operator.id));
    return nextHash;
  }

  const member = await findStaffByEmailAcrossWorkspaces(db, user.email);
  if (!member || !(await verifyPassword(input.current_password, member.passwordHash))) throw wrong;
  const scope = scopeFor(member.workspaceId);
  await runAtomically(db, [
    staffPasswordUpdate(db, scope, member.id, nextHash, false),
    accessEventInsert(db, scope, {
      id: newId(ID_PREFIXES.accessEvent, now),
      actorEmail: member.email,
      action: 'password_changed',
      targetEmail: member.email,
      detail: null,
      createdAt: now,
    }),
  ]);
  return sessionCredential(nextHash, member.mfaResetAt);
}

export async function resetStaffPassword(
  db: Db,
  scope: Scope,
  actorEmail: string,
  id: string,
  now: number = Date.now(),
) {
  const target = await getStaffById(db, scope, id);
  if (!target) throw new HttpError(404, 'not_found', 'That person is not on the team.');
  if (target.email === actorEmail.toLowerCase()) {
    throw new HttpError(409, 'self_change', 'Change your own password from your account menu.');
  }
  const oneTimePassword = generateOneTimePassword();
  await runAtomically(db, [
    staffPasswordUpdate(db, scope, id, await hashPassword(oneTimePassword), true),
    accessEventInsert(db, scope, {
      id: newId(ID_PREFIXES.accessEvent, now),
      actorEmail,
      action: 'password_reset',
      targetEmail: target.email,
      detail: null,
      createdAt: now,
    }),
  ]);
  return { email: target.email, name: target.name, one_time_password: oneTimePassword };
}

export async function resetTenantAdminPassword(
  db: Db,
  operatorEmail: string,
  tenantId: string,
  email: string,
  now: number = Date.now(),
) {
  const member = await findStaffByEmailAcrossWorkspaces(db, email);
  if (!member || member.workspaceId !== tenantId || member.role !== 'admin') {
    throw new HttpError(404, 'not_found', 'That workspace has no admin with that email.');
  }
  return resetStaffPassword(db, scopeFor(tenantId), operatorEmail, member.id, now);
}
