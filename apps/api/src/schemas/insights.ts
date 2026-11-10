import { z } from '@hono/zod-openapi';
import { CLASSIFIED_TYPES, POLICY_REASON_CODES, RECOMMENDED_ACTIONS } from '@trails/shared';

export const queueItemSchema = z
  .object({
    id: z.string(),
    customer_name: z.string(),
    classified_type: z.enum(CLASSIFIED_TYPES).nullable(),
    amount_minor: z.number().int(),
    sla_due_at: z.number().int(),
    recommendation: z.enum(['approve', 'escalate', 'reject']),
    confidence: z.number(),
    reasons: z.array(z.enum(POLICY_REASON_CODES)),
  })
  .openapi('QueueItem');

export const overviewSchema = z
  .object({
    now: z.number().int(),
    queue: z.array(queueItemSchema),
    awaiting_count: z.number().int(),
    at_risk_count: z.number().int(),
    value_in_review_minor: z.number().int(),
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
    type: z.enum(CLASSIFIED_TYPES),
    cases: z.number().int(),
    auto_resolved_percent: z.number().int(),
    agreement_percent: z.number().int().nullable(),
    median_minutes: z.number().int(),
  })
  .openapi('TypePerformance');

export const overrideRowSchema = z
  .object({
    dispute_id: z.string(),
    classified_type: z.enum(CLASSIFIED_TYPES).nullable(),
    agent_recommended: z.enum(RECOMMENDED_ACTIONS).nullable(),
    analyst_chose: z.enum(['reverse_debit', 'refund_duplicate', 'none']).nullable(),
    reason: z.string().nullable(),
    created_at: z.number().int(),
  })
  .openapi('OverrideRow');

export const insightsSchema = z
  .object({
    days: z.number().int(),
    kpis: z.array(insightsKpiSchema),
    arrivals: z.array(z.array(z.number().int())),
    types: z.array(typePerformanceSchema),
    overrides: z.array(overrideRowSchema),
  })
  .openapi('Insights');
