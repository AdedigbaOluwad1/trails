import { z } from '@hono/zod-openapi';
import { CURRENCIES } from '@trails/shared';

export const queueItemSchema = z
  .object({
    id: z.string(),
    reference: z.string(),
    case_type: z.string(),
    amount_minor: z.number().int().nullable(),
    currency: z.enum(CURRENCIES),
    state: z.string(),
    sla_due_at: z.number().int(),
    created_at: z.number().int(),
    outcome_key: z.string().nullable(),
    outcome_label: z.string().nullable(),
    confidence: z.number().nullable(),
  })
  .openapi('QueueItem');

export const overviewSchema = z
  .object({
    now: z.number().int(),
    queue: z.array(queueItemSchema),
    awaiting_count: z.number().int(),
    at_risk_count: z.number().int(),
    inquiries: z
      .object({ open: z.number().int(), overdue: z.number().int() })
      .describe('Inquiries with outside parties waiting for an answer, and those past follow-up'),
    value_in_review_minor: z
      .number()
      .int()
      .openapi({ description: 'Kobo. Counts only cases whose currency is NGN.' }),
    auto_resolved_percent: z.number(),
    auto_resolved_delta: z.number().nullable(),
    trends: z.object({
      awaiting: z.array(z.number()),
      at_risk: z.array(z.number()),
      auto_resolved: z.array(z.number()),
    }),
  })
  .openapi('Overview');

export const integritySchema = z
  .object({
    verified: z.boolean(),
    investigations_checked: z.number().int(),
    steps_checked: z.number().int(),
    checked_at: z.number().int(),
    broken: z.object({ investigation_id: z.string(), seq: z.number().int() }).nullable(),
  })
  .openapi('Integrity');

export const insightsQuerySchema = z.object({
  days: z.coerce
    .number()
    .int()
    .refine((value) => [7, 30, 90].includes(value), 'days must be 7, 30 or 90')
    .default(30)
    .openapi({ param: { name: 'days', in: 'query' }, example: 30 }),
});

export const insightsKpiSchema = z
  .object({
    key: z.enum(['auto_resolved', 'analyst_agreed', 'median_resolution', 'within_window']),
    unit: z.enum(['percent', 'minutes', 'hours']),
    value: z.number(),
    delta: z.number().nullable(),
    trend: z.array(z.number()),
  })
  .openapi('InsightsKpi');

export const typePerformanceSchema = z
  .object({
    type: z.string(),
    cases: z.number().int(),
    auto_resolved_percent: z.number().int(),
    agreement_percent: z.number().int().nullable(),
    median_minutes: z.number().int(),
  })
  .openapi('TypePerformance');

export const overrideRowSchema = z
  .object({
    case_id: z.string(),
    case_type: z.string().nullable(),
    agent_recommended: z.string().nullable(),
    analyst_chose: z.string().nullable(),
    reason: z.string().nullable(),
    created_at: z.number().int(),
  })
  .openapi('OverrideRow');

const shareSchema = z
  .object({
    value: z.number().min(0).max(1).nullable(),
    part: z.number().int(),
    whole: z.number().int(),
  })
  .openapi('Share');

export const operationsSchema = z
  .object({
    backlog: z.object({
      total: z.number().int(),
      under_1h: z.number().int(),
      from_1h_to_24h: z.number().int(),
      from_1d_to_3d: z.number().int(),
      over_3d: z.number().int(),
    }),
    deadlines: z.object({
      overdue_open: z.number().int(),
      due_later_today: z.number().int(),
      resolved_late: shareSchema,
    }),
    resolved_without_escalation: shareSchema,
    auto_resolved_overturned: shareSchema,
    small_sample_below: z
      .number()
      .int()
      .describe('Shares over fewer cases than this are too small to call a trend'),
  })
  .openapi('Operations');

export const insightsSchema = z
  .object({
    days: z.number().int(),
    operations: operationsSchema,
    kpis: z.array(insightsKpiSchema),
    arrivals: z.array(z.array(z.number().int())),
    types: z.array(typePerformanceSchema),
    overrides: z.array(overrideRowSchema),
  })
  .openapi('Insights');
