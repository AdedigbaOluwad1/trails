import { z } from '@hono/zod-openapi';
import { ACTION_STATES, CURRENCIES } from '@trails/shared';
import { epochMs, jsonRecord, minorUnits, scalar, sha256Hex, snakeKey } from './primitives';

export const INTERNAL_OPERATIONS = [
  'escalate',
  'reject',
  'close',
  'assign',
  'note',
  'inquiry',
] as const;

export const BINDING_SOURCE_PATTERN =
  /^(?:case\.[a-z][a-z0-9_.]*|tool\.[a-z][a-z0-9_]*\.[A-Za-z0-9_.]+|action\.id)$/;

export const actionBindingSchema = z
  .union([
    z.object({ from: z.string().regex(BINDING_SOURCE_PATTERN) }).strict(),
    z.object({ const: scalar }).strict(),
  ])
  .openapi('ActionBinding');

const common = {
  key: snakeKey,
  on_outcome: snakeKey,
  description: z.string().trim().max(300).optional(),
};

export const externalActionSchema = z.object({
  ...common,
  kind: z.literal('external'),
  delivery: z.object({ type: z.literal('webhook'), endpoint: snakeKey }).strict(),
  params: z.record(snakeKey, actionBindingSchema),
  requires_approval: z.boolean().default(true),
  confirm_with: z
    .object({
      tool: snakeKey,
      expect: z.object({ path: z.string().min(1).max(200), eq: scalar }).strict(),
    })
    .optional(),
  max_amount_minor: minorUnits.optional(),
});

export const inquirySchema = z
  .object({
    party: z.string().trim().min(2).max(80).openapi({ example: 'the beneficiary bank' }),
    question: z
      .string()
      .trim()
      .min(10)
      .max(300)
      .describe('Written by the case type author. Never taken from the model.'),
    params: z.record(snakeKey, actionBindingSchema),
    answers: z.array(snakeKey).min(2).max(6),
    follow_up_hours: z.number().int().min(1).max(720),
  })
  .strict()
  .openapi('Inquiry');

export const internalActionSchema = z.object({
  ...common,
  kind: z.literal('internal'),
  operation: z.enum(INTERNAL_OPERATIONS),
  requires_approval: z.boolean().default(false),
  inquiry: inquirySchema.optional(),
});

export const actionDefinitionSchema = z
  .discriminatedUnion('kind', [externalActionSchema, internalActionSchema])
  .openapi('ActionDefinition');

export const actionStateSchema = z.enum(ACTION_STATES).openapi('ActionState');

export const actionEventSchema = z
  .object({
    id: z.string(),
    seq: z.number().int().positive(),
    state: actionStateSchema,
    actor: z.string(),
    reason: z.string().nullable(),
    payload_hash: sha256Hex,
    ledger_entry_id: z.string().nullable(),
    created_at: epochMs,
  })
  .openapi('ActionEvent');

export const actionSchema = z
  .object({
    id: z.string(),
    case_id: z.string(),
    case_ref: z.string().nullable(),
    investigation_id: z.string().nullable(),
    action_key: snakeKey,
    kind: z.enum(['external', 'internal']),
    outcome: snakeKey,
    state: actionStateSchema,
    shadow: z.boolean(),
    amount_minor: minorUnits.nullable(),
    currency: z.enum(CURRENCIES).openapi({ description: 'The currency of amount_minor.' }),
    requires_approval: z.boolean(),
    payload: jsonRecord,
    payload_hash: sha256Hex,
    evidence_summary: z.string(),
    inquiry: z
      .object({ party: z.string(), question: z.string(), answers: z.array(snakeKey) })
      .nullable()
      .describe('Set when the action is an inquiry with an outside party'),
    events: z.array(actionEventSchema),
    created_at: epochMs,
    updated_at: epochMs,
  })
  .openapi('Action');

export const approveActionBodySchema = z
  .object({ note: z.string().trim().max(500).optional() })
  .openapi('ApproveActionBody');

export const rejectActionBodySchema = z
  .object({ reason: z.string().trim().min(10).max(500) })
  .openapi('RejectActionBody');

export const answerInquiryBodySchema = z
  .object({
    answer: snakeKey,
    note: z.string().trim().max(500).optional(),
  })
  .openapi('AnswerInquiryBody');
