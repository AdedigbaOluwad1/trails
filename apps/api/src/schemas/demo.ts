import { z } from '@hono/zod-openapi';
import { CLASSIFIED_TYPES, DISPUTE_STATUSES, POLICY_DISPOSITIONS } from '@trails/shared';

export const demoSubmitBodySchema = z
  .object({
    count: z.number().int().min(1).max(40).optional(),
    types: z.array(z.enum(CLASSIFIED_TYPES)).optional(),
    all: z.boolean().optional(),
  })
  .openapi('DemoSubmit');

export const demoSubmitResultSchema = z
  .object({
    created: z.number().int(),
    dispute_ids: z.array(z.string()),
    remaining: z.number().int(),
  })
  .openapi('DemoSubmitResult');

export const evalRowSchema = z
  .object({
    demo_case_id: z.string(),
    dispute_id: z.string(),
    scenario: z.string(),
    status: z.enum(DISPUTE_STATUSES),
    pending: z.boolean(),
    expected_type: z.enum(CLASSIFIED_TYPES),
    actual_type: z.enum(CLASSIFIED_TYPES).nullable(),
    expected_disposition: z.enum(POLICY_DISPOSITIONS),
    actual_disposition: z.enum(POLICY_DISPOSITIONS).nullable(),
    type_match: z.boolean(),
    disposition_match: z.boolean(),
    match: z.boolean(),
    evidence_valid: z.boolean().nullable(),
    duration_ms: z.number().int().nullable(),
  })
  .openapi('EvalRow');

const scenarioStatSchema = z.object({
  scenario: z.string(),
  total: z.number().int(),
  classification_accuracy: z.number(),
  disposition_accuracy: z.number(),
});

export const evalSummarySchema = z
  .object({
    total_cases: z.number().int(),
    submitted: z.number().int(),
    pending: z.number().int(),
    evaluated: z.number().int(),
    classification_accuracy: z.number(),
    disposition_accuracy: z.number(),
    evidence_validity_rate: z.number(),
    avg_investigation_ms: z.number(),
    p95_investigation_ms: z.number(),
    by_scenario: z.array(scenarioStatSchema),
    models: z.array(z.object({ profile: z.string(), model: z.string(), count: z.number().int() })),
  })
  .openapi('EvalSummary');

export const evalResponseSchema = z
  .object({
    rows: z.array(evalRowSchema),
    accuracy: z.number(),
    summary: evalSummarySchema,
  })
  .openapi('EvalResponse');
