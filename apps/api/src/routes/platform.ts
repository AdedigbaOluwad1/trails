import { z } from '@hono/zod-openapi';
import { permissionsOf } from '@trails/shared';
import type { Context } from 'hono';
import { define } from '../contracts/define';
import { requirePlatformPermission, platformGuard } from '../middleware/planes';
import { sessionSchema } from '../schemas/access';
import {
  createTenantBodySchema,
  resetTenantAdminBodySchema,
  resetTenantAdminMfaBodySchema,
  createdTenantSchema,
  operatorCaseViewSchema,
  platformHealthSchema,
  platformMetricsQuerySchema,
  platformMetricsSchema,
  suspendTenantBodySchema,
  tenantPageSchema,
  tenantSchema,
} from '../schemas/platform';
import { idPathParam, pageQuery } from '../schemas/primitives';
import { readCaseUnderGrant } from '../services/breakGlassAccess';
import { getPlatformHealth, getPlatformMetrics } from '../services/platformMetrics';
import {
  createTenant,
  getTenant,
  listTenants,
  restoreTenant,
  suspendTenant,
} from '../services/tenants';
import type { HonoEnv } from '../types';
import { mfaResetResultSchema, passwordResetSchema } from '../schemas/team';
import { resetTenantAdminMfa } from '../services/mfa';
import { resetTenantAdminPassword } from '../services/passwords';
import { createRouter } from './router';

const validated = <S extends z.ZodType>(
  c: Context<HonoEnv>,
  target: 'query' | 'param' | 'json',
): z.infer<S> =>
  (c.req as unknown as { valid: (t: string) => unknown }).valid(target) as z.infer<S>;

const tenantId = idPathParam('ws_01J9Z');

const sessionRoute = define({
  id: 'getPlatformSession',
  method: 'get',
  path: '/platform/session',
  tag: 'Platform',
  summary: 'The platform operator session: short-lived, with MFA confirmed',
  task: 'R02',
  permission: 'authenticated',
  middleware: [],
  ok: sessionSchema,
});

const breakGlassReadRoute = define({
  id: 'readBreakGlassCase',
  method: 'get',
  path: '/platform/break-glass/{grant_id}/cases/{case_id}',
  tag: 'Platform',
  summary: 'Read one named case under an active grant. Each read is logged to the tenant',
  task: 'R06',
  permission: 'platform.tenants.manage',
  middleware: [requirePlatformPermission('platform.tenants.manage')],
  params: z.object({ grant_id: z.string().min(1).max(64), case_id: z.string().min(1).max(64) }),
  ok: operatorCaseViewSchema,
  errors: [404, 409],
});

const healthRoute = define({
  id: 'getPlatformHealth',
  method: 'get',
  path: '/platform/health',
  tag: 'Platform',
  summary: 'System health, queue depth, error rates and tool health counts',
  task: 'R04',
  permission: 'platform.health.view',
  middleware: [requirePlatformPermission('platform.health.view')],
  ok: platformHealthSchema,
});

const metricsRoute = define({
  id: 'getPlatformMetrics',
  method: 'get',
  path: '/platform/metrics',
  tag: 'Platform',
  summary: 'Aggregate usage over a period. No case content',
  task: 'R04',
  permission: 'platform.metrics.view',
  middleware: [requirePlatformPermission('platform.metrics.view')],
  query: platformMetricsQuerySchema,
  ok: platformMetricsSchema,
});

const listRoute = define({
  id: 'listTenants',
  method: 'get',
  path: '/platform/tenants',
  tag: 'Platform',
  summary: 'Tenants with bucketed usage counts',
  task: 'R05',
  permission: 'platform.metrics.view',
  middleware: [requirePlatformPermission('platform.metrics.view')],
  query: pageQuery,
  ok: tenantPageSchema,
});

const createRoute = define({
  id: 'createTenant',
  method: 'post',
  path: '/platform/tenants',
  tag: 'Platform',
  summary: 'Create a workspace and invite its first admin',
  task: 'R05',
  permission: 'platform.tenants.manage',
  middleware: [requirePlatformPermission('platform.tenants.manage')],
  body: createTenantBodySchema,
  ok: createdTenantSchema,
  status: 201,
  errors: [409],
});

const getRoute = define({
  id: 'getTenant',
  method: 'get',
  path: '/platform/tenants/{id}',
  tag: 'Platform',
  summary: 'One tenant with usage counts',
  task: 'R05',
  permission: 'platform.metrics.view',
  middleware: [requirePlatformPermission('platform.metrics.view')],
  params: tenantId,
  ok: tenantSchema,
  errors: [404],
});

const suspendRoute = define({
  id: 'suspendTenant',
  method: 'post',
  path: '/platform/tenants/{id}/suspend',
  tag: 'Platform',
  summary: 'Suspend a workspace. Nothing is deleted',
  task: 'R05',
  permission: 'platform.tenants.manage',
  middleware: [requirePlatformPermission('platform.tenants.manage')],
  params: tenantId,
  body: suspendTenantBodySchema,
  ok: tenantSchema,
  errors: [404, 409],
});

const restoreRoute = define({
  id: 'restoreTenant',
  method: 'post',
  path: '/platform/tenants/{id}/restore',
  tag: 'Platform',
  summary: 'Restore a suspended workspace',
  task: 'R05',
  permission: 'platform.tenants.manage',
  middleware: [requirePlatformPermission('platform.tenants.manage')],
  params: tenantId,
  ok: tenantSchema,
  errors: [404, 409],
});

const resetAdminRoute = define({
  id: 'resetTenantAdminPassword',
  method: 'post',
  path: '/platform/tenants/{id}/admin-password-reset',
  tag: 'Platform',
  summary: 'Give a workspace admin a new one-time password',
  task: 'R05',
  permission: 'platform.tenants.manage',
  middleware: [requirePlatformPermission('platform.tenants.manage')],
  params: tenantId,
  body: resetTenantAdminBodySchema,
  ok: passwordResetSchema,
  errors: [404],
});

const resetAdminMfaRoute = define({
  id: 'resetTenantAdminMfa',
  method: 'post',
  path: '/platform/tenants/{id}/admin-mfa-reset',
  tag: 'Platform',
  summary: 'Reset a workspace admin’s second factor so they set up a new authenticator',
  task: 'R05',
  permission: 'platform.tenants.manage',
  middleware: [requirePlatformPermission('platform.tenants.manage')],
  params: tenantId,
  body: resetTenantAdminMfaBodySchema,
  ok: mfaResetResultSchema,
  errors: [404, 409],
});

const deps = (c: Context<HonoEnv>) => ({
  db: c.get('db'),
  operatorEmail: c.get('user').email,
});

export const platformRoutes = createRouter();

platformRoutes.use('/platform/*', platformGuard);

platformRoutes
  .openapi(sessionRoute, (c) => {
    const user = c.get('user');
    return c.json(
      {
        plane: 'platform' as const,
        user: {
          id: user.email,
          name: user.name ?? user.email,
          email: user.email,
          role: 'platform_operator' as const,
        },
        workspace: null,
        permissions: [...permissionsOf('platform_operator')],
        mfa_verified: user.mfaVerified === true,
        expires_at: user.sessionExpiresAt ?? Date.now(),
      },
      200,
    );
  })
  .openapi(breakGlassReadRoute, async (c) => {
    const params = validated<z.ZodObject<{ grant_id: z.ZodString; case_id: z.ZodString }>>(
      c,
      'param',
    );
    return c.json(
      await readCaseUnderGrant(c.get('db'), {
        grantId: params.grant_id,
        caseId: params.case_id,
        operator: c.get('user').email,
      }),
      200,
    );
  })
  .openapi(healthRoute, async (c) => c.json(await getPlatformHealth(c.get('db'), Date.now()), 200))
  .openapi(metricsRoute, async (c) =>
    c.json(
      await getPlatformMetrics(
        c.get('db'),
        validated<typeof platformMetricsQuerySchema>(c, 'query').days,
        Date.now(),
      ),
      200,
    ),
  )
  .openapi(listRoute, async (c) => {
    const query = validated<typeof pageQuery>(c, 'query');
    return c.json(await listTenants(c.get('db'), query.page, query.page_size), 200);
  })
  .openapi(createRoute, async (c) =>
    c.json(await createTenant(deps(c), validated<typeof createTenantBodySchema>(c, 'json')), 201),
  )
  .openapi(getRoute, async (c) =>
    c.json(await getTenant(c.get('db'), validated<typeof tenantId>(c, 'param').id), 200),
  )
  .openapi(suspendRoute, async (c) =>
    c.json(
      await suspendTenant(
        deps(c),
        validated<typeof tenantId>(c, 'param').id,
        validated<typeof suspendTenantBodySchema>(c, 'json').reason,
      ),
      200,
    ),
  )
  .openapi(resetAdminRoute, async (c) =>
    c.json(
      await resetTenantAdminPassword(
        c.get('db'),
        c.get('user').email,
        validated<typeof tenantId>(c, 'param').id,
        validated<typeof resetTenantAdminBodySchema>(c, 'json').email,
      ),
      200,
    ),
  )
  .openapi(resetAdminMfaRoute, async (c) => {
    const body = validated<typeof resetTenantAdminMfaBodySchema>(c, 'json');
    return c.json(
      await resetTenantAdminMfa(
        c.get('db'),
        c.get('user').email,
        validated<typeof tenantId>(c, 'param').id,
        body.email,
        body.reason,
      ),
      200,
    );
  })
  .openapi(restoreRoute, async (c) =>
    c.json(await restoreTenant(deps(c), validated<typeof tenantId>(c, 'param').id), 200),
  );
