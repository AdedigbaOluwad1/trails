import { z } from '@hono/zod-openapi';
import { WORKSPACE_STATUSES } from '@trails/shared';
import { epochMs, kebabKey } from './primitives';
import { TOOL_HEALTH_STATES } from './tools';

export const bucketedCountSchema = z
  .object({
    value: z.number().int().nonnegative().nullable(),
    below_threshold: z.boolean(),
  })
  .openapi('BucketedCount');

export const latencyPercentilesSchema = z
  .object({
    p50: z.number().int().nonnegative(),
    p95: z.number().int().nonnegative(),
    p99: z.number().int().nonnegative(),
  })
  .openapi('LatencyPercentiles');

export const toolHealthCountsSchema = z
  .object(
    Object.fromEntries(
      TOOL_HEALTH_STATES.map((state) => [state, z.number().int().nonnegative()]),
    ) as Record<(typeof TOOL_HEALTH_STATES)[number], z.ZodNumber>,
  )
  .openapi('ToolHealthCounts');

export const platformHealthSchema = z
  .object({
    generated_at: epochMs,
    queue_depth: z.number().int().nonnegative(),
    queue_oldest_age_seconds: z.number().int().nonnegative(),
    error_counts: z.object({
      last_hour: z.number().int().nonnegative(),
      last_day: z.number().int().nonnegative(),
    }),
    error_rate: z.number().min(0).max(1),
    latency_ms: latencyPercentilesSchema,
    tool_health: toolHealthCountsSchema,
    active_workspaces: z.number().int().nonnegative(),
    suspended_workspaces: z.number().int().nonnegative(),
  })
  .openapi('PlatformHealth');

export const tenantUsageSchema = z
  .object({
    cases_opened: bucketedCountSchema,
    investigations: bucketedCountSchema,
    tokens: bucketedCountSchema,
    cost_minor: z.number().int().nonnegative().nullable(),
    actions_sent: bucketedCountSchema,
  })
  .openapi('TenantUsage');

export const tenantSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    slug: kebabKey,
    plan: z.string(),
    region: z.string(),
    status: z.enum(WORKSPACE_STATUSES),
    created_at: epochMs,
    usage: tenantUsageSchema,
    tool_health: toolHealthCountsSchema,
    member_count: z.number().int().nonnegative(),
  })
  .openapi('Tenant');

export const tenantPageSchema = z
  .object({
    items: z.array(tenantSchema),
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
  })
  .openapi('TenantPage');

export const createdTenantSchema = tenantSchema
  .extend({
    first_admin: z.object({
      email: z.string(),
      staff_id: z.string(),
      one_time_password: z.string(),
    }),
  })
  .openapi('CreatedTenant');

export const resetTenantAdminBodySchema = z
  .object({ email: z.email() })
  .openapi('ResetTenantAdminBody');

export const resetTenantAdminMfaBodySchema = z
  .object({ email: z.email(), reason: z.string().trim().min(3).max(300) })
  .openapi('ResetTenantAdminMfaBody');

export const createTenantBodySchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    slug: kebabKey,
    plan: z.enum(['pilot', 'standard', 'enterprise']),
    region: z.enum(['ng', 'gh', 'ke', 'za']),
    first_admin_email: z.email(),
    first_admin_name: z.string().trim().min(2).max(100),
  })
  .openapi('CreateTenantBody');

export const suspendTenantBodySchema = z
  .object({ reason: z.string().trim().min(10).max(500) })
  .openapi('SuspendTenantBody');

export const platformMetricsQuerySchema = z.object({
  days: z.coerce
    .number()
    .int()
    .refine((v) => [7, 30, 90].includes(v))
    .default(30),
});

export const platformMetricsSchema = z
  .object({
    days: z.number().int(),
    daily: z.array(
      z.object({
        date: z.string(),
        cases_opened: z.number().int().nonnegative(),
        investigations: z.number().int().nonnegative(),
        tokens: z.number().int().nonnegative(),
        errors: z.number().int().nonnegative(),
      }),
    ),
    totals: z.object({
      cases_opened: z.number().int().nonnegative(),
      investigations: z.number().int().nonnegative(),
      tokens: z.number().int().nonnegative(),
      cost_minor: z.number().int().nonnegative(),
    }),
    latency_ms: latencyPercentilesSchema,
  })
  .openapi('PlatformMetrics');

export const workspaceMetricsSchema = z
  .object({
    cases_opened: z.number().int().nonnegative(),
    investigations: z.number().int().nonnegative(),
    tokens: z.number().int().nonnegative(),
    auto_resolve_rate: z.number().min(0).max(1).nullable(),
    tool_health: toolHealthCountsSchema,
    deadlines_at_risk: z.number().int().nonnegative(),
  })
  .openapi('WorkspaceMetrics');

export const operatorCaseViewSchema = z
  .object({
    grant_id: z.string(),
    case_id: z.string(),
    state: z.string(),
    intake: z.record(z.string(), z.unknown()),
    masked_fields: z.array(z.string()),
    read_logged_at: epochMs,
  })
  .openapi('OperatorCaseView');
