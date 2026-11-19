import { z } from '@hono/zod-openapi';
import { scalar, snakeKey } from './primitives';

export const FACT_PATTERN =
  /^(?:(?:case|decision|evidence)\.[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*|tool\.[a-z][a-z0-9_]*(?:\.[A-Za-z0-9_]+(?:\[\d+\])?)+|inquiry\.[a-z][a-z0-9_]*\.result)$/;

export const factSchema = z
  .string()
  .regex(FACT_PATTERN)
  .openapi({ example: 'decision.confidence' });

const eqLeaf = z.object({ fact: factSchema, eq: scalar }).strict();
const neqLeaf = z.object({ fact: factSchema, neq: scalar }).strict();
const gtLeaf = z.object({ fact: factSchema, gt: z.number() }).strict();
const gteLeaf = z.object({ fact: factSchema, gte: z.number() }).strict();
const ltLeaf = z.object({ fact: factSchema, lt: z.number() }).strict();
const lteLeaf = z.object({ fact: factSchema, lte: z.number() }).strict();
const inLeaf = z.object({ fact: factSchema, in: z.array(scalar).min(1).max(50) }).strict();

export const comparisonSchema = z
  .union([eqLeaf, neqLeaf, gtLeaf, gteLeaf, ltLeaf, lteLeaf, inLeaf])
  .openapi('RuleComparison');

export type RuleExpression =
  | z.infer<typeof comparisonSchema>
  | { all: RuleExpression[] }
  | { any: RuleExpression[] }
  | { not: RuleExpression };

export const ruleExpressionSchema: z.ZodType<RuleExpression> = z
  .lazy(() =>
    z.union([
      comparisonSchema,
      z.object({ all: z.array(ruleExpressionSchema).min(1).max(20) }).strict(),
      z.object({ any: z.array(ruleExpressionSchema).min(1).max(20) }).strict(),
      z.object({ not: ruleExpressionSchema }).strict(),
    ]),
  )
  .openapi('RuleExpression');

export const DISPOSITION_NAMES = ['auto_resolve', 'needs_review'] as const;

export const dispositionSchema = z.enum(DISPOSITION_NAMES).openapi('Disposition');

export const ruleOutcomeSchema = z
  .object({
    disposition: dispositionSchema,
    reason: snakeKey,
  })
  .openapi('RuleOutcome');

export const ruleSchema = z
  .object({
    id: snakeKey,
    description: z.string().trim().max(300).optional(),
    when: ruleExpressionSchema,
    then: ruleOutcomeSchema,
  })
  .openapi('Rule');

export const ruleSetSchema = z
  .object({
    rules: z.array(ruleSchema).max(50),
    default: ruleOutcomeSchema,
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.rules.forEach((rule, index) => {
      if (seen.has(rule.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['rules', index, 'id'],
          message: 'Rule ids must be unique.',
        });
      }
      seen.add(rule.id);
    });
  })
  .openapi('RuleSet');
