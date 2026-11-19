import { z } from '@hono/zod-openapi';
import { CURRENCIES, DEFINITION_STATUSES } from '@trails/shared';
import { actionDefinitionSchema } from './actionDefs';
import { epochMs, kebabKey, scalar, sha256Hex, snakeKey, unitInterval } from './primitives';
import { ruleExpressionSchema, ruleOutcomeSchema, ruleSchema } from './rules';

export const INTAKE_FIELD_TYPES = [
  'string',
  'integer',
  'money_minor',
  'boolean',
  'date',
  'enum',
] as const;

export const intakeFieldSchema = z
  .object({
    key: snakeKey,
    label: z.string().trim().min(1).max(80),
    type: z.enum(INTAKE_FIELD_TYPES),
    required: z.boolean().default(true),
    enum: z.array(z.string().min(1).max(80)).min(1).max(50).optional(),
    pattern: z.string().max(200).optional(),
    max_length: z.number().int().min(1).max(5000).optional(),
    free_text: z.boolean().default(false),
    sensitive: z.boolean().default(false),
  })
  .superRefine((field, ctx) => {
    if (field.type === 'enum' && !field.enum) {
      ctx.addIssue({ code: 'custom', path: ['enum'], message: 'List the allowed values.' });
    }
  })
  .openapi('IntakeField');

export const intakeSchemaSchema = z
  .object({
    fields: z.array(intakeFieldSchema).min(1).max(40),
    amount_field: snakeKey.optional(),
    currency: z
      .enum(CURRENCIES)
      .default('NGN')
      .openapi({ description: 'The currency of the field named by amount_field.' }),
    reference_field: snakeKey.optional(),
  })
  .superRefine((schema, ctx) => {
    const keys = new Set(schema.fields.map((f) => f.key));
    if (keys.size !== schema.fields.length) {
      ctx.addIssue({ code: 'custom', path: ['fields'], message: 'Field keys must be unique.' });
    }
    for (const name of ['amount_field', 'reference_field'] as const) {
      const value = schema[name];
      if (value && !keys.has(value)) {
        ctx.addIssue({ code: 'custom', path: [name], message: 'Name one of the intake fields.' });
      }
    }
  })
  .openapi('IntakeSchema');

export const caseTypeToolRefSchema = z
  .object({ name: snakeKey, required: z.boolean().default(true) })
  .openapi('CaseTypeToolRef');

export const outcomeDefinitionSchema = z
  .object({
    key: snakeKey,
    label: z.string().trim().min(1).max(80),
    description: z.string().trim().max(300).optional(),
    auto_eligible: z.boolean(),
    adverse: z
      .boolean()
      .default(true)
      .describe(
        'True when the outcome goes against the customer. An adverse outcome always needs a person, whatever the rules say. Unset counts as adverse.',
      ),
  })
  .openapi('OutcomeDefinition');

export const caseTypeDefinitionSchema = z
  .object({
    key: kebabKey,
    name: z.string().trim().min(2).max(100),
    instructions: z.string().trim().min(10).max(8000),
    sla_hours: z
      .number()
      .int()
      .min(1)
      .max(24 * 90),
    intake: intakeSchemaSchema,
    tools: z.array(caseTypeToolRefSchema).min(1).max(30),
    outcomes: z.array(outcomeDefinitionSchema).min(2).max(12),
    fallback_outcome: snakeKey.optional(),
    sensitive_when: ruleExpressionSchema.optional(),
    actions: z.array(actionDefinitionSchema).max(30).default([]),
    rules: z.array(ruleSchema).max(50).default([]),
    default: ruleOutcomeSchema.default({ disposition: 'needs_review', reason: 'no_rule_matched' }),
  })
  .superRefine((def, ctx) => {
    const outcomeKeys = new Set(def.outcomes.map((o) => o.key));
    if (def.fallback_outcome && !outcomeKeys.has(def.fallback_outcome)) {
      ctx.addIssue({
        code: 'custom',
        path: ['fallback_outcome'],
        message: 'Name one of the outcomes.',
      });
    }
    if (outcomeKeys.size !== def.outcomes.length) {
      ctx.addIssue({ code: 'custom', path: ['outcomes'], message: 'Outcome keys must be unique.' });
    }
    def.actions.forEach((action, index) => {
      if (!outcomeKeys.has(action.on_outcome)) {
        ctx.addIssue({
          code: 'custom',
          path: ['actions', index, 'on_outcome'],
          message: 'The action names an outcome this case type does not have.',
        });
      }
      if (action.kind === 'internal') {
        const isInquiry = action.operation === 'inquiry';
        if (isInquiry !== (action.inquiry !== undefined)) {
          ctx.addIssue({
            code: 'custom',
            path: ['actions', index, 'inquiry'],
            message: isInquiry
              ? 'An inquiry needs the party, question, answers and follow-up time.'
              : 'Only an inquiry action takes inquiry settings.',
          });
        }
      }
    });
    const ruleIds = new Set<string>();
    def.rules.forEach((rule, index) => {
      if (ruleIds.has(rule.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['rules', index, 'id'],
          message: 'Rule ids must be unique.',
        });
      }
      ruleIds.add(rule.id);
    });
    const toolNames = new Set(def.tools.map((t) => t.name));
    def.actions.forEach((action, index) => {
      if (action.kind === 'external' && action.confirm_with) {
        if (!toolNames.has(action.confirm_with.tool)) {
          ctx.addIssue({
            code: 'custom',
            path: ['actions', index, 'confirm_with', 'tool'],
            message: 'Confirm with a tool that this case type uses.',
          });
        }
      }
    });
  })
  .openapi('CaseTypeDefinition');

export const caseTypeSummarySchema = z
  .object({
    id: z.string(),
    key: kebabKey,
    name: z.string(),
    status: z.enum(DEFINITION_STATUSES),
    current_version: z.number().int().nullable(),
    current_version_id: z.string().nullable(),
    open_cases: z.number().int().nonnegative(),
    updated_at: epochMs,
  })
  .openapi('CaseTypeSummary');

export const caseTypeVersionSchema = z
  .object({
    id: z.string(),
    version: z.number().int().positive(),
    definition: caseTypeDefinitionSchema,
    definition_hash: sha256Hex,
    published_by: z.string(),
    created_at: epochMs,
  })
  .openapi('CaseTypeVersion');

export const caseTypeDetailSchema = z
  .object({
    id: z.string(),
    key: kebabKey,
    name: z.string(),
    status: z.enum(DEFINITION_STATUSES),
    current: caseTypeVersionSchema.nullable(),
    versions: z.array(
      z.object({
        id: z.string(),
        version: z.number().int(),
        published_by: z.string(),
        created_at: epochMs,
      }),
    ),
  })
  .openapi('CaseTypeDetail');

export const createCaseTypeBodySchema = z
  .object({ definition: caseTypeDefinitionSchema })
  .openapi('CreateCaseTypeBody');

export const publishCaseTypeBodySchema = z
  .object({
    definition: caseTypeDefinitionSchema,
    note: z.string().trim().max(300).optional(),
  })
  .openapi('PublishCaseTypeBody');

export const decisionEvidenceSchema = z
  .object({
    step_id: z.string().min(1).max(40),
    path: z.string().min(1).max(200),
    quote: z.string().max(300).optional(),
    supports: z.string().trim().min(1).max(300),
  })
  .openapi('DecisionEvidence');

export const decisionSchema = z
  .object({
    outcome: snakeKey,
    confidence: unitInterval,
    summary: z.string().trim().min(1).max(1200),
    evidence: z.array(decisionEvidenceSchema).max(20),
    flags: z.array(snakeKey).max(10),
    message_to_requester: z.string().trim().max(800).optional(),
  })
  .openapi('Decision');

export const packSchema = z
  .object({
    key: kebabKey,
    name: z.string(),
    description: z.string(),
    connection: z.object({ key: kebabKey, base_url: z.string().url() }).optional(),
    tools: z.array(z.object({ definition: z.unknown(), sample: z.record(z.string(), scalar) })),
    case_type: caseTypeDefinitionSchema,
  })
  .openapi('Pack');

export const packSummarySchema = z
  .object({
    key: kebabKey,
    name: z.string(),
    description: z.string(),
    tool_count: z.number().int(),
    connection_key: kebabKey.nullable(),
    imported: z.boolean(),
    probe_fields: z
      .array(
        z.object({
          name: snakeKey,
          type: z.enum(['string', 'integer', 'number', 'boolean']),
        }),
      )
      .openapi({
        description:
          'The check values every tool in the pack needs before it can be checked on a schedule.',
      }),
  })
  .openapi('PackSummary');

export const importPackBodySchema = z
  .object({
    connection_map: z.record(kebabKey, z.string()).default({}),
    probe_sample: z.record(snakeKey, z.union([z.string(), z.number(), z.boolean()])).default({}),
  })
  .openapi('ImportPackBody');

export const importPackResultSchema = z
  .object({
    case_type_id: z.string(),
    case_type_version_id: z.string(),
    tool_ids: z.array(z.string()),
    missing_connections: z.array(kebabKey),
  })
  .openapi('ImportPackResult');
