import { DEMO_WORKSPACE_ID, ID_PREFIXES, MS_PER_HOUR } from '@trails/shared';
import { sessionCredential } from './adminSession';
import { runAtomically } from '../db/batch';
import type { Db } from '../db/client';
import { DEMO_SCOPE, scopeFor } from '../db/scope';
import { newId } from '../db/ids';
import { accessEventInsert } from '../db/repos/accessEvents';
import {
  countStaff,
  findStaffByEmailAcrossWorkspaces,
  findStaffByIdentityAcrossWorkspaces,
  staffInsert,
  staffSignInUpdate,
  type StaffRow,
} from '../db/repos/staff';
import { HttpError } from '../errors';
import { assertWorkspaceActive } from '../services/workspaceStatus';
import type { AuthUser } from '../types';

const SIGN_IN_REFRESH_MS = MS_PER_HOUR;

export const DEV_EMAIL = 'dev@local';

function titleCase(email: string) {
  const local = email.split('@')[0] ?? email;
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function adminList(adminEmails: string | undefined) {
  return (adminEmails ?? '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}

function toUser(row: StaffRow, mode: 'dev' | 'access', signedInAt: number | null): AuthUser {
  return {
    email: row.email,
    role: row.role,
    workspaceId: row.workspaceId,
    name: row.name,
    staffId: row.staffId,
    authMode: mode,
    signedInAt,
    mustChangePassword: row.mustChangePassword,
    credentialHash: row.passwordHash ? sessionCredential(row.passwordHash, row.mfaResetAt) : null,
  };
}

async function bootstrapAdmin(db: Db, email: string, now: number): Promise<StaffRow> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row: StaffRow = {
      id: newId(ID_PREFIXES.staff, now),
      workspaceId: DEMO_WORKSPACE_ID,
      staffId: String(100000 + Math.floor(Math.random() * 900000)),
      name: titleCase(email),
      email,
      role: 'admin',
      status: 'active',
      invitedBy: null,
      passwordHash: null,
      mustChangePassword: false,
      mfaResetAt: null,
      createdAt: now,
      lastSignInAt: now,
    };
    try {
      await runAtomically(db, [
        staffInsert(db, DEMO_SCOPE, row),
        accessEventInsert(db, DEMO_SCOPE, {
          id: newId(ID_PREFIXES.accessEvent, now),
          actorEmail: email,
          action: 'first_sign_in',
          targetEmail: email,
          detail: 'First admin, set up from the configured admin emails',
          createdAt: now,
        }),
      ]);
      return row;
    } catch {
      const existing = await findStaffByEmailAcrossWorkspaces(db, email);
      if (existing) return existing;
    }
  }
  throw new HttpError(500, 'internal_error', 'Could not set up the first admin');
}

export async function resolveStaff(
  db: Db,
  identity: string,
  mode: 'dev' | 'access',
  adminEmails: string | undefined,
  now: number,
): Promise<AuthUser> {
  let row =
    mode === 'dev'
      ? await findStaffByIdentityAcrossWorkspaces(db, identity)
      : await findStaffByEmailAcrossWorkspaces(db, identity);

  if (!row) {
    if (mode === 'dev' && identity === DEV_EMAIL) {
      return {
        email: DEV_EMAIL,
        role: 'admin',
        workspaceId: DEMO_WORKSPACE_ID,
        name: 'Dev user',
        staffId: '000000',
        authMode: 'dev',
        signedInAt: now,
      };
    }
    const empty = (await countStaff(db, DEMO_SCOPE)) === 0;
    if (mode === 'access' && empty && adminList(adminEmails).includes(identity)) {
      row = await bootstrapAdmin(db, identity, now);
      return toUser(row, mode, row.lastSignInAt);
    }
    throw new HttpError(
      403,
      'no_access',
      "Your account isn't set up for this app. Ask an admin to add you.",
    );
  }

  if (row.status === 'suspended') {
    throw new HttpError(403, 'suspended', 'This account is suspended. Ask an admin to restore it.');
  }

  const scope = scopeFor(row.workspaceId);
  await assertWorkspaceActive(db, row.workspaceId);

  if (row.status === 'invited') {
    await runAtomically(db, [
      staffSignInUpdate(db, scope, row.id, { lastSignInAt: now, status: 'active' }),
      accessEventInsert(db, scope, {
        id: newId(ID_PREFIXES.accessEvent, now),
        actorEmail: row.email,
        action: 'first_sign_in',
        targetEmail: row.email,
        detail: null,
        createdAt: now,
      }),
    ]);
    return toUser({ ...row, status: 'active', lastSignInAt: now }, mode, now);
  }

  if (!row.lastSignInAt || now - row.lastSignInAt > SIGN_IN_REFRESH_MS) {
    await runAtomically(db, [staffSignInUpdate(db, scope, row.id, { lastSignInAt: now })]);
    return toUser(row, mode, now);
  }
  return toUser(row, mode, row.lastSignInAt);
}
