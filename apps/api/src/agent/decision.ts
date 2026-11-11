import { z } from '@hono/zod-openapi';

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
