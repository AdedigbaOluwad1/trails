import { eq } from 'drizzle-orm';
import type { StaffRole } from '@trails/shared';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { workspaces } from '../db/schema';
import { PERMISSION_NAMES } from '../schemas/access';

type SessionPermission = (typeof PERMISSION_NAMES)[number];

const WORKSPACE_PERMISSIONS = PERMISSION_NAMES.filter((name) => !name.startsWith('platform.'));

const ANALYST_PERMISSIONS: SessionPermission[] = [
  'workspace.metrics.view',
  'cases.view_content',
  'cases.view_status',
  'cases.create',
  'cases.note',
  'cases.escalate',
  'decisions.override',
  'actions.decide',
  'values.reveal',
  'simulator.view',
  'ledger.view',
  'ledger.verify',
  'proof.download',
];

const SUPPORT_PERMISSIONS: SessionPermission[] = [
  'cases.view_status',
  'cases.create',
  'cases.note',
  'cases.escalate_request',
  'ledger.view_own_status',
];

export function sessionRole(role: StaffRole): 'admin' | 'analyst' | 'support' {
  return role === 'viewer' ? 'support' : role;
}

export function sessionPermissions(role: StaffRole): SessionPermission[] {
  if (role === 'admin') return [...WORKSPACE_PERMISSIONS];
  if (role === 'analyst') return ANALYST_PERMISSIONS;
  return SUPPORT_PERMISSIONS;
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
