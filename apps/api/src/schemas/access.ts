import { z } from '@hono/zod-openapi';
import {
  PERMISSION_NAMES,
  PLANES,
  PLATFORM_ROLE_NAMES,
  ROLE_NAMES,
  WORKSPACE_ROLE_NAMES,
} from '@trails/shared';

export { PERMISSION_NAMES, PLATFORM_ROLE_NAMES, ROLE_NAMES, WORKSPACE_ROLE_NAMES };

export const roleSchema = z.enum(ROLE_NAMES).openapi('Role');
export const workspaceRoleSchema = z.enum(WORKSPACE_ROLE_NAMES).openapi('WorkspaceRole');
export const permissionSchema = z.enum(PERMISSION_NAMES).openapi('Permission');

export const planeSchema = z.enum(PLANES).openapi('Plane');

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
    mfa_enrolled: z.boolean(),
    must_change_password: z.boolean(),
    expires_at: z.number().int(),
    deployment_mode: z.enum(['hosted', 'sealed']),
  })
  .openapi('Session');

export const rolePermissionsSchema = z
  .object({
    role: roleSchema,
    permissions: z.array(permissionSchema),
  })
  .openapi('RolePermissions');
