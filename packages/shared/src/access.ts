export const PLANES = ['platform', 'workspace'] as const;
export type Plane = (typeof PLANES)[number];

export const WORKSPACE_ROLE_NAMES = ['admin', 'analyst', 'support'] as const;
export type WorkspaceRoleName = (typeof WORKSPACE_ROLE_NAMES)[number];

export const PLATFORM_ROLE_NAMES = ['platform_operator'] as const;
export type PlatformRoleName = (typeof PLATFORM_ROLE_NAMES)[number];

export const ROLE_NAMES = ['platform_operator', 'admin', 'analyst', 'support'] as const;
export type RoleName = (typeof ROLE_NAMES)[number];

export const PERMISSION_NAMES = [
  'platform.health.view',
  'platform.metrics.view',
  'platform.tenants.manage',
  'workspace.metrics.view',
  'cases.view_content',
  'cases.view_sensitive',
  'cases.view_raw',
  'cases.view_status',
  'cases.create',
  'cases.note',
  'cases.escalate',
  'cases.escalate_request',
  'decisions.override',
  'actions.decide',
  'values.reveal',
  'tools.manage',
  'connections.manage',
  'case_types.manage',
  'simulator.run',
  'simulator.view',
  'safety.manage',
  'members.manage',
  'api_keys.manage',
  'webhooks.manage',
  'model_profile.manage',
  'break_glass.grant',
  'ledger.view',
  'ledger.view_own_status',
  'ledger.verify',
  'proof.download',
  'access_log.view',
] as const;
export type PermissionName = (typeof PERMISSION_NAMES)[number];

export const PLATFORM_PERMISSION_PREFIX = 'platform.';

export const EVIDENCE_PERMISSIONS = [
  'cases.view_content',
  'values.reveal',
  'ledger.view',
  'ledger.verify',
  'proof.download',
] as const satisfies readonly PermissionName[];

export const DECISION_PERMISSIONS = [
  'decisions.override',
  'actions.decide',
] as const satisfies readonly PermissionName[];

export const ROLE_PERMISSIONS: Record<RoleName, readonly PermissionName[]> = {
  platform_operator: ['platform.health.view', 'platform.metrics.view', 'platform.tenants.manage'],
  admin: [
    'workspace.metrics.view',
    'cases.view_content',
    'cases.view_sensitive',
    'cases.view_raw',
    'cases.view_status',
    'cases.create',
    'cases.note',
    'cases.escalate',
    'tools.manage',
    'connections.manage',
    'case_types.manage',
    'simulator.run',
    'simulator.view',
    'safety.manage',
    'members.manage',
    'api_keys.manage',
    'webhooks.manage',
    'model_profile.manage',
    'break_glass.grant',
    'ledger.view',
    'ledger.verify',
    'proof.download',
    'access_log.view',
  ],
  analyst: [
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
  ],
  support: [
    'cases.view_status',
    'cases.create',
    'cases.note',
    'cases.escalate_request',
    'ledger.view_own_status',
  ],
};

export function isRoleName(value: unknown): value is RoleName {
  return typeof value === 'string' && (ROLE_NAMES as readonly string[]).includes(value);
}

export function isPermissionName(value: unknown): value is PermissionName {
  return typeof value === 'string' && (PERMISSION_NAMES as readonly string[]).includes(value);
}

export function planeOf(role: RoleName): Plane {
  return (PLATFORM_ROLE_NAMES as readonly string[]).includes(role) ? 'platform' : 'workspace';
}

export function planeOfPermission(permission: PermissionName): Plane {
  return permission.startsWith(PLATFORM_PERMISSION_PREFIX) ? 'platform' : 'workspace';
}

export function permissionsOf(role: RoleName): readonly PermissionName[] {
  return ROLE_PERMISSIONS[role];
}

export function hasPermission(
  role: RoleName | null | undefined,
  permission: PermissionName,
): boolean {
  return role ? ROLE_PERMISSIONS[role].includes(permission) : false;
}

export interface Principal {
  plane: Plane;
  role: RoleName;
}

export type GuardDenial = 'unauthenticated' | 'wrong_plane' | 'missing_permission';

export function checkAccess(
  principal: Principal | null | undefined,
  plane: Plane,
  permission?: PermissionName,
): GuardDenial | null {
  if (!principal) return 'unauthenticated';
  if (principal.plane !== plane || planeOf(principal.role) !== plane) return 'wrong_plane';
  if (permission && !hasPermission(principal.role, permission)) return 'missing_permission';
  return null;
}
