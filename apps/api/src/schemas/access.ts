import { z } from '@hono/zod-openapi';

export const WORKSPACE_ROLE_NAMES = ['admin', 'analyst', 'support'] as const;
export const PLATFORM_ROLE_NAMES = ['platform_operator'] as const;
export const ROLE_NAMES = ['platform_operator', 'admin', 'analyst', 'support'] as const;

export const PERMISSION_NAMES = [
  'platform.health.view',
  'platform.metrics.view',
  'platform.tenants.manage',
  'workspace.metrics.view',
  'cases.view_content',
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

export const roleSchema = z.enum(ROLE_NAMES).openapi('Role');
export const workspaceRoleSchema = z.enum(WORKSPACE_ROLE_NAMES).openapi('WorkspaceRole');
export const permissionSchema = z.enum(PERMISSION_NAMES).openapi('Permission');

export const planeSchema = z.enum(['platform', 'workspace']).openapi('Plane');

export const sessionSchema = z
  .object({
    plane: planeSchema,
    user: z.object({
      id: z.string(),
      name: z.string(),
      email: z.string(),
      role: roleSchema,
    }),
    workspace: z
      .object({
        id: z.string(),
        name: z.string(),
        status: z.enum(['active', 'suspended']),
        shadow_mode: z.boolean(),
        auto_resolve_enabled: z.boolean(),
        auto_execute_enabled: z.boolean(),
      })
      .nullable(),
    permissions: z.array(permissionSchema),
    mfa_verified: z.boolean(),
    expires_at: z.number().int(),
  })
  .openapi('Session');

export const rolePermissionsSchema = z
  .object({
    role: roleSchema,
    permissions: z.array(permissionSchema),
  })
  .openapi('RolePermissions');
