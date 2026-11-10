import { z } from '@hono/zod-openapi';
import { CLASSIFIED_TYPES, DISPUTE_STATUSES } from '@trails/shared';

export const metricsSchema = z
  .object({
    counts_by_status: z.record(z.enum(DISPUTE_STATUSES), z.number().int()),
    resolved_count: z.number().int(),
    auto_resolution_rate: z.number(),
    review_rate: z.number(),
    override_rate: z.number(),
    avg_investigation_ms: z.number(),
    p50_investigation_ms: z.number(),
    p95_investigation_ms: z.number(),
    sla: z.object({ at_risk: z.number().int(), breached: z.number().int() }),
    throughput_by_hour: z.array(z.object({ hour: z.number().int(), count: z.number().int() })),
    by_type: z.array(z.object({ type: z.enum(CLASSIFIED_TYPES), count: z.number().int() })),
    outcomes_by_type: z.array(
      z.object({ type: z.enum(CLASSIFIED_TYPES), values: z.record(z.string(), z.number().int()) }),
    ),
    provider_usage: z.array(
      z.object({
        profile: z.string(),
        model: z.string(),
        count: z.number().int(),
        avg_ms: z.number(),
      }),
    ),
    oldest_review_at: z.number().int().nullable(),
  })
  .openapi('Metrics');
