import { z } from '@hono/zod-openapi';
import {
  createTenantBodySchema,
  operatorCaseViewSchema,
  platformHealthSchema,
  platformMetricsQuerySchema,
  platformMetricsSchema,
  suspendTenantBodySchema,
  tenantPageSchema,
  tenantSchema,
} from '../schemas/platform';
import { idPathParam, pageQuery } from '../schemas/primitives';
import { define } from './define';

const breakGlassCase = z.object({
  grant_id: z
    .string()
    .min(1)
    .openapi({ param: { name: 'grant_id', in: 'path' }, example: 'bgg_01J9Z' }),
  case_id: z
    .string()
    .min(1)
    .openapi({ param: { name: 'case_id', in: 'path' }, example: 'cas_01J9Z' }),
});

const tenantId = idPathParam('ws_01J9Z');

export const platformContracts = [
  define({
    id: 'getPlatformHealth',
    method: 'get',
    path: '/platform/health',
    tag: 'Platform',
    summary: 'System health, queue depth, error rates and tool health counts',
    task: 'R04',
    permission: 'platform.health.view',
    ok: platformHealthSchema,
  }),
  define({
    id: 'getPlatformMetrics',
    method: 'get',
    path: '/platform/metrics',
    tag: 'Platform',
    summary: 'Aggregate usage over a period. No case content',
    task: 'R04',
    permission: 'platform.metrics.view',
    query: platformMetricsQuerySchema,
    ok: platformMetricsSchema,
  }),
  define({
    id: 'listTenants',
    method: 'get',
    path: '/platform/tenants',
    tag: 'Platform',
    summary: 'Tenants with bucketed usage counts',
    task: 'R05',
    permission: 'platform.metrics.view',
    query: pageQuery,
    ok: tenantPageSchema,
  }),
  define({
    id: 'createTenant',
    method: 'post',
    path: '/platform/tenants',
    tag: 'Platform',
    summary: 'Create a workspace and invite its first admin',
    task: 'R05',
    permission: 'platform.tenants.manage',
    body: createTenantBodySchema,
    ok: tenantSchema,
    status: 201,
    errors: [409],
  }),
  define({
    id: 'getTenant',
    method: 'get',
    path: '/platform/tenants/{id}',
    tag: 'Platform',
    summary: 'One tenant with usage counts',
    task: 'R05',
    permission: 'platform.metrics.view',
    params: tenantId,
    ok: tenantSchema,
    errors: [404],
  }),
  define({
    id: 'suspendTenant',
    method: 'post',
    path: '/platform/tenants/{id}/suspend',
    tag: 'Platform',
    summary: 'Suspend a workspace. Nothing is deleted',
    task: 'R05',
    permission: 'platform.tenants.manage',
    params: tenantId,
    body: suspendTenantBodySchema,
    ok: tenantSchema,
    errors: [404, 409],
  }),
  define({
    id: 'restoreTenant',
    method: 'post',
    path: '/platform/tenants/{id}/restore',
    tag: 'Platform',
    summary: 'Restore a suspended workspace',
    task: 'R05',
    permission: 'platform.tenants.manage',
    params: tenantId,
    ok: tenantSchema,
    errors: [404, 409],
  }),
  define({
    id: 'readBreakGlassCase',
    method: 'get',
    path: '/platform/break-glass/{grant_id}/cases/{case_id}',
    tag: 'Platform',
    summary: 'Read one named case under an active grant. Each read is logged to the tenant',
    task: 'R06',
    permission: 'platform.tenants.manage',
    params: breakGlassCase,
    ok: operatorCaseViewSchema,
    errors: [404, 409],
  }),
];
