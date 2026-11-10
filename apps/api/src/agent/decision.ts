import { z } from '@hono/zod-openapi';
import { AGENT_OUTCOMES, CLASSIFIED_TYPES, RECOMMENDED_ACTIONS, RISK_LEVELS } from '@trails/shared';
import { isParseError, type ToolDef } from '../ai/provider';

export const SUBMIT_DECISION = 'submit_decision';

export const evidenceEntrySchema = z.object({
  tool_call_id: z
    .string()
    .min(1)
    .max(64)
    .describe('The step_id (for example S3) returned by the tool call that supports this claim'),
  claim: z.string().trim().min(1).max(400).describe('What that tool result shows'),
  path: z
    .string()
    .regex(/^[A-Za-z0-9_]+[.[\]A-Za-z0-9_]*$/)
    .max(200)
    .optional()
    .describe('The field in that tool result that shows it, exactly as listed in its Returns'),
  quote: z.string().max(200).optional().describe('The value of that field, copied exactly'),
});

export type EvidenceEntry = z.infer<typeof evidenceEntrySchema>;

export const decisionSchema = z.object({
  classified_type: z.enum(CLASSIFIED_TYPES).describe('What kind of dispute this is'),
  outcome: z
    .enum(AGENT_OUTCOMES)
    .describe(
      'auto_resolve to fix it, escalate for a person to review, reject if the charge is legitimate',
    ),
  confidence: z.number().min(0).max(1).describe('Between 0 and 1'),
  risk_level: z.enum(RISK_LEVELS),
  fraud_suspected: z.boolean(),
  recommended_action: z.enum(RECOMMENDED_ACTIONS),
  reasoning: z.string().min(50).max(1500).describe('Why, citing the evidence'),
  evidence: z.array(evidenceEntrySchema).min(1).max(10),
  customer_message: z
    .string()
    .min(20)
    .max(800)
    .describe('Plain English message to the customer, at most 120 words, masked identifiers only'),
});

export type Decision = z.infer<typeof decisionSchema>;

export function decisionJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(decisionSchema, { io: 'input' }) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}

export const submitDecisionTool: ToolDef = {
  name: SUBMIT_DECISION,
  description:
    'Submit the final decision for this dispute. Call it exactly once, after you have gathered the evidence you need. Ends the investigation.',
  parameters: decisionJsonSchema(),
};

export type ParsedDecision = { ok: true; data: Decision } | { ok: false; error: string };

const NUMBER_TEXT = /^\s*(?:\d+(?:\.\d+)?|\.\d+)\s*$/;

function parseJsonArray(text: string): unknown[] | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function normalizeDecisionArgs(args: unknown): unknown {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return args;
  const out: Record<string, unknown> = { ...(args as Record<string, unknown>) };

  if (typeof out.evidence === 'string') {
    const list = parseJsonArray(out.evidence);
    if (list) out.evidence = list;
  }
  if (typeof out.fraud_suspected === 'string') {
    const text = out.fraud_suspected.trim().toLowerCase();
    if (text === 'true') out.fraud_suspected = true;
    else if (text === 'false') out.fraud_suspected = false;
  }
  if (typeof out.confidence === 'string' && NUMBER_TEXT.test(out.confidence)) {
    out.confidence = Number(out.confidence);
  }
  return out;
}

export function parseDecision(args: unknown): ParsedDecision {
  if (isParseError(args)) {
    return { ok: false, error: 'The arguments were not valid JSON. Send a JSON object.' };
  }
  const parsed = decisionSchema.safeParse(normalizeDecisionArgs(args));
  if (parsed.success) return { ok: true, data: parsed.data };
  const problems = parsed.error.issues
    .map((issue) => `${issue.path.join('.') || 'arguments'}: ${issue.message}`)
    .join('; ');
  return {
    ok: false,
    error: `The decision was rejected. Fix these and call submit_decision again. ${problems}`,
  };
}
