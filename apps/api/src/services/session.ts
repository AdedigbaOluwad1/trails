import { eq } from 'drizzle-orm';
import { permissionsOf, type PermissionName, type StaffRole } from '@trails/shared';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { workspaces } from '../db/schema';

export function sessionRole(role: StaffRole): 'admin' | 'analyst' | 'support' {
  return role === 'viewer' ? 'support' : role;
}

export function sessionPermissions(role: StaffRole): PermissionName[] {
  return [...permissionsOf(sessionRole(role))];
}

export async function buildSession(
  db: Db,
  scope: Scope,
  user: {
    email: string;
    name?: string;
    staffId?: string;
    role: StaffRole;
    mustChangePassword?: boolean;
  },
  now: number,
) {
  const rows = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, scope.workspaceId))
    .limit(1);
  const workspace = rows[0];
  return {
    plane: 'workspace' as const,
    user: {
      id: user.staffId ?? user.email,
      name: user.name ?? user.email,
      email: user.email,
      role: sessionRole(user.role),
    },
    workspace: workspace
      ? {
          id: workspace.id,
          name: workspace.name,
          status: workspace.status === 'suspended' ? ('suspended' as const) : ('active' as const),
          shadow_mode: workspace.shadowMode,
          auto_resolve_enabled: workspace.autoResolveEnabled,
          auto_execute_enabled: workspace.autoExecuteEnabled,
        }
      : null,
    permissions: sessionPermissions(user.role),
    mfa_verified: true,
    mfa_enrolled: false,
    must_change_password: user.mustChangePassword === true,
    expires_at: now + 60 * 60 * 1000,
  };
}
