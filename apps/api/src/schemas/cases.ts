import { z } from '@hono/zod-openapi';
import { CASE_QUEUES, CASE_STATES, CURRENCIES, LEDGER_KINDS, RESOLVERS } from '@trails/shared';
import { actionSchema } from './actionDefs';
import { dispositionSchema } from './rules';
import { decisionEvidenceSchema, decisionSchema } from './caseTypes';
import { epochMs, jsonRecord, kebabKey, minorUnits, reasonText, snakeKey } from './primitives';
import { FIELD_KINDS } from './tools';

export const caseStateSchema = z.enum(CASE_STATES).openapi('CaseState');

export const createCaseBodySchema = z
  .object({
    case_type: kebabKey,
    external_ref: z.string().trim().min(1).max(120).optional(),
    intake: jsonRecord,
  })
  .openapi('CreateCaseBody');

export const createCaseResultSchema = z
  .object({
    id: z.string(),
    state: caseStateSchema,
    due_at: epochMs,
    created: z.boolean(),
  })
  .openapi('CreateCaseResult');

const stateList = z
  .string()
  .optional()
  .transform((raw, ctx) => {
    if (raw === undefined || raw === '') return undefined;
    const states = raw.split(',').map((part) => part.trim());
    const bad = states.find((part) => !(CASE_STATES as readonly string[]).includes(part));
    if (bad !== undefined) {
      ctx.addIssue({ code: 'custom', message: `Unknown state: ${bad}` });
      return z.NEVER;
    }
    return [...new Set(states)] as (typeof CASE_STATES)[number][];
  })
  .openapi({
    description: 'One state, or several separated by commas',
    example: 'awaiting_review,escalated',
  });

export const caseListQuerySchema = z.object({
  state: stateList,
  case_type: kebabKey.optional(),
  q: z.string().trim().max(100).optional(),
  due_before: z.coerce.number().int().optional(),
  queue: z
    .enum(CASE_QUEUES)
    .optional()
    .describe('Only cases in this queue. The compliance queue needs cases.view_sensitive.'),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(25),
});

export const caseListItemSchema = z
  .object({
    id: z.string(),
    case_type: kebabKey,
    case_type_name: z.string(),
    external_ref: z.string().nullable(),
    state: caseStateSchema,
    amount_minor: minorUnits.nullable(),
    currency: z.enum(CURRENCIES),
    outcome: snakeKey.nullable(),
    confidence: z.number().min(0).max(1).nullable(),
    disposition: dispositionSchema.nullable(),
    pending_action: z.boolean(),
    queue: z.enum(CASE_QUEUES).nullable(),
    due_at: epochMs,
    created_at: epochMs,
  })
  .openapi('CaseListItem');

export const casePageSchema = z
  .object({
    items: z.array(caseListItemSchema),
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
  })
  .openapi('CasePage');

export const verifiedEvidenceSchema = decisionEvidenceSchema
  .extend({
    verified: z.boolean(),
    problem: z.string().nullable(),
    value: z.string().nullable(),
  })
  .openapi('VerifiedEvidence');

export const investigationSummarySchema = z
  .object({
    id: z.string(),
    attempt: z.number().int(),
    status: z.enum(['running', 'completed', 'failed']),
    profile: z.string(),
    model: z.string(),
    case_type_version_id: z.string().nullable(),
    tool_versions: z.record(z.string(), z.string()),
    decision: decisionSchema.nullable(),
    disposition: dispositionSchema.nullable(),
    disposition_reasons: z.array(z.string()),
    evidence: z.array(verifiedEvidenceSchema),
    evidence_valid: z.boolean(),
    steps_count: z.number().int(),
    tokens_in: z.number().int(),
    tokens_out: z.number().int(),
    error: z.string().nullable(),
    started_at: epochMs,
    finished_at: epochMs.nullable(),
  })
  .openapi('InvestigationSummary');

export const caseNoteSchema = z
  .object({ id: z.string(), author: z.string(), note: z.string(), created_at: epochMs })
  .openapi('CaseNote');

export const caseDetailSchema = z
  .object({
    view: z.literal('full'),
    id: z.string(),
    case_type: kebabKey,
    case_type_name: z.string(),
    case_type_version_id: z.string(),
    case_type_version: z.number().int().nullable(),
    external_ref: z.string().nullable(),
    state: caseStateSchema,
    sensitive: z.boolean(),
    queue: z.enum(CASE_QUEUES).nullable(),
    intake: jsonRecord,
    masked_fields: z.array(z.string()),
    outcomes: z.array(z.object({ key: snakeKey, label: z.string() })),
    notes: z.array(caseNoteSchema),
    amount_minor: minorUnits.nullable(),
    currency: z.enum(CURRENCIES),
    resolved_by: z.enum(RESOLVERS).nullable(),
    resolved_at: epochMs.nullable(),
    due_at: epochMs,
    created_at: epochMs,
    updated_at: epochMs,
    investigation: investigationSummarySchema.nullable(),
    actions: z.array(actionSchema),
    message_to_requester: z.string().nullable(),
    ledger_entry_count: z.number().int().nonnegative(),
  })
  .openapi('CaseDetail');

export const caseSupportViewSchema = z
  .object({
    view: z.literal('support'),
    id: z.string(),
    case_type_name: z.string(),
    external_ref: z.string().nullable(),
    state: caseStateSchema,
    status_text: z.string().describe('Where the case is, in words a customer can hear'),
    next_step: z.string(),
    owner: z.string(),
    reply_draft: z
      .string()
      .describe('A reply drafted from case fields only, never from model text'),
    notes: z.array(caseNoteSchema),
    due_at: epochMs,
    created_at: epochMs,
    resolved_at: epochMs.nullable(),
  })
  .strict()
  .openapi('CaseSupportView');

export const caseViewSchema = z
  .discriminatedUnion('view', [caseDetailSchema, caseSupportViewSchema])
  .openapi('CaseView');

export const traceFactSchema = z
  .object({
    path: z.string(),
    label: z.string(),
    kind: z.enum(FIELD_KINDS),
    value: z.union([z.string(), z.number(), z.boolean()]).nullable(),
    masked: z.boolean(),
    documented: z.boolean(),
  })
  .openapi('TraceFact');

export const traceStepSchema = z
  .object({
    ws_seq: z.number().int(),
    seq: z.number().int().nullable(),
    kind: z.enum(LEDGER_KINDS),
    tool: z.string().nullable(),
    tool_version_id: z.string().nullable(),
    step_ref: z
      .string()
      .nullable()
      .describe('S1, S2 and so on for tool results, the numbering evidence citations use'),
    tool_ok: z.boolean().nullable(),
    tool_error: z.string().nullable(),
    facts: z.array(traceFactSchema).nullable(),
    title: z.string().describe('A short heading for the step in plain words, with no tool names'),
    sentence: z.string().describe('What the step did, in plain words, with no codes or JSON'),
    input: z.unknown(),
    output: z.unknown(),
    latency_ms: z.number().int(),
    hash: z.string(),
    created_at: epochMs,
  })
  .openapi('CaseTraceStep');

export const caseTraceSchema = z
  .object({
    case_id: z.string(),
    investigation_id: z.string().nullable(),
    currency: z.enum(CURRENCIES),
    steps: z.array(traceStepSchema),
    timeline: z
      .object({
        hops: z.array(
          z.object({
            order: z.number().int(),
            label: z.string(),
            reached: z.boolean(),
            step_ref: z.string().nullable(),
            tool: z.string().nullable(),
          }),
        ),
        stopped_at: z.number().int().nullable(),
      })
      .openapi('MoneyTimeline'),
  })
  .openapi('CaseTrace');

export const overrideCaseBodySchema = z
  .object({
    outcome: snakeKey,
    reason: reasonText,
    message_to_requester: z.string().trim().max(800).optional(),
  })
  .openapi('OverrideCaseBody');

export const escalateCaseBodySchema = z.object({ reason: reasonText }).openapi('EscalateCaseBody');

export const caseNoteBodySchema = z
  .object({ note: z.string().trim().min(1).max(1000) })
  .openapi('CaseNoteBody');

export const revealBodySchema = z
  .object({
    field: z.string().min(1).max(200),
    reason: reasonText,
  })
  .openapi('RevealBody');

export const revealResultSchema = z
  .object({ field: z.string(), value: z.string(), logged_at: epochMs })
  .openapi('RevealResult');

export const approvalQueueQuerySchema = z.object({
  state: z.enum(['awaiting_approval', 'shadow', 'all']).default('awaiting_approval'),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(25),
});

export const approvalPageSchema = z
  .object({
    items: z.array(actionSchema),
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
  })
  .openapi('ApprovalPage');
