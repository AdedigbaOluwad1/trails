import { z } from '@hono/zod-openapi';
import { RISK_LEVELS } from '@trails/shared';
import { isParseError, type ToolDef } from '../ai/provider';
import type { CaseTypeDefinitionData } from './composer';
import { SUBMIT_DECISION, evidenceEntrySchema, normalizeDecisionArgs } from './decision';

const requiredPathEvidence = evidenceEntrySchema.extend({
  path: evidenceEntrySchema.shape.path.unwrap(),
});
import type { DecisionSpec } from './runtime';

export function buildDecisionSchema(outcomeKeys: [string, ...string[]]) {
  return z.object({
    outcome: z
      .enum(outcomeKeys)
      .describe('The outcome that fits the evidence. Use one of the listed values'),
    confidence: z.number().min(0).max(1).describe('Between 0 and 1'),
    risk_level: z.enum(RISK_LEVELS),
    fraud_suspected: z.boolean().default(false),
    reasoning: z.string().min(50).max(1500).describe('Why, citing the evidence'),
    evidence: z.array(requiredPathEvidence).min(1).max(10),
    customer_message: z
      .string()
      .min(20)
      .max(800)
      .describe('Plain message to the customer, at most 120 words, masked identifiers only'),
  });
}

export type GeneratedDecision = z.infer<ReturnType<typeof buildDecisionSchema>>;

export const GENERATED_FALLBACK_MESSAGE =
  'Thank you for your patience. Your request needs a closer look from our team and we will update you as soon as we can.';

export function buildDecisionSpec(def: CaseTypeDefinitionData): DecisionSpec<GeneratedDecision> {
  const keys = def.outcomes.map((o) => o.key) as [string, ...string[]];
  const schema = buildDecisionSchema(keys);
  const jsonSchema = z.toJSONSchema(schema, { io: 'input' }) as Record<string, unknown>;
  delete jsonSchema.$schema;

  const tool: ToolDef = {
    name: SUBMIT_DECISION,
    description:
      'Submit the final decision for this case. Call it exactly once, after you have gathered the evidence you need. Ends the investigation.',
    parameters: jsonSchema,
  };

  const fallbackOutcome =
    def.outcomes.find((o) => o.key === def.fallback_outcome) ??
    def.outcomes.find((o) => !o.auto_eligible) ??
    def.outcomes[0];
  const fallback: GeneratedDecision = {
    outcome: (fallbackOutcome ?? def.outcomes[0]!).key,
    confidence: 0,
    risk_level: 'medium',
    fraud_suspected: false,
    reasoning: 'Agent did not reach a decision within limits.',
    evidence: [],
    customer_message: GENERATED_FALLBACK_MESSAGE,
  };

  return {
    tool,
    fallback,
    fallbackReason: fallback.reasoning,
    parse(args) {
      if (isParseError(args)) {
        return { ok: false, error: 'The arguments were not valid JSON. Send a JSON object.' };
      }
      const parsed = schema.safeParse(normalizeDecisionArgs(args));
      if (parsed.success) return { ok: true, data: parsed.data };
      const problems = parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'arguments'}: ${issue.message}`)
        .join('; ');
      return {
        ok: false,
        error: `The decision was rejected. Fix these and call submit_decision again. ${problems}`,
      };
    },
  };
}
