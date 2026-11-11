import { z } from '@hono/zod-openapi';
import { dispositionSchema, ruleOutcomeSchema, ruleSetSchema } from './rules';
import { epochMs } from './primitives';

export const simulateBodySchema = z
  .object({
    draft: ruleSetSchema,
    limit: z.number().int().min(1).max(500).default(100),
    since: epochMs.optional(),
  })
  .openapi('SimulateBody');

export const simulationRowSchema = z
  .object({
    investigation_id: z.string(),
    case_id: z.string(),
    before: ruleOutcomeSchema,
    after: ruleOutcomeSchema,
    flipped: z.boolean(),
  })
  .openapi('SimulationRow');

export const simulationResultSchema = z
  .object({
    considered: z.number().int().nonnegative(),
    compared: z.number().int().nonnegative(),
    skipped: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
    flipped: z.number().int().nonnegative(),
    to_auto_resolve: z.number().int().nonnegative(),
    to_needs_review: z.number().int().nonnegative(),
    by_disposition: z.array(
      z.object({
        disposition: dispositionSchema,
        before: z.number().int().nonnegative(),
        after: z.number().int().nonnegative(),
      }),
    ),
    rows: z.array(simulationRowSchema).max(500),
  })
  .openapi('SimulationResult');
