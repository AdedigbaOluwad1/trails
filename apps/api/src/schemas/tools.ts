import { z } from '@hono/zod-openapi';
import { DEFINITION_STATUSES } from '@trails/shared';
import { epochMs, jsonRecord, kebabKey, scalar, sha256Hex, snakeKey } from './primitives';

export const TOOL_HEALTH_STATES = ['unknown', 'green', 'amber', 'red'] as const;
export const FIELD_KINDS = [
  'text',
  'number',
  'boolean',
  'money_minor',
  'timestamp',
  'identifier',
] as const;
export const MASK_KINDS = ['none', 'email', 'phone', 'account', 'last4', 'name', 'full'] as const;

export const bindingSchema = z
  .union([
    z.object({ from: z.string().regex(/^case\.[a-z][a-z0-9_.]*$/) }).strict(),
    z.object({ const: scalar }).strict(),
  ])
  .openapi('Binding');

export const queryBindingSchema = z
  .union([
    z.object({ from: z.string().regex(/^case\.[a-z][a-z0-9_.]*$/) }).strict(),
    z.object({ const: scalar }).strict(),
    z.object({ input: snakeKey }).strict(),
  ])
  .openapi('QueryBinding');

const pathTemplate = z
  .string()
  .regex(/^\/[A-Za-z0-9._~\-/{}]*$/)
  .max(300)
  .openapi({ example: '/transaction/verify/{reference}' });

export const toolInputSchema = z
  .object({
    type: z.enum(['string', 'integer', 'number', 'boolean']),
    description: z.string().trim().max(300).optional(),
    bind: bindingSchema.optional(),
    enum: z.array(scalar).min(1).max(50).optional(),
    pattern: z.string().max(200).optional(),
    max_length: z.number().int().min(1).max(500).optional(),
  })
  .superRefine((input, ctx) => {
    const freeText =
      input.type === 'string' && input.bind === undefined && !input.enum && !input.pattern;
    if (freeText) {
      ctx.addIssue({
        code: 'custom',
        message: 'A free-text input the model supplies needs an enum or a pattern.',
      });
    }
  })
  .openapi('ToolInput');

export const toolResponseFieldSchema = z
  .object({
    path: z
      .string()
      .regex(/^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+|\[\d+\])*$/)
      .openapi({ example: 'data.status' }),
    meaning: z.string().trim().min(1).max(300),
    label: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .optional()
      .describe(
        'A short name for the field shown to analysts. The model reads meaning; analysts see label when it is set',
      ),
    enum: z.array(scalar).max(50).optional(),
    kind: z.enum(FIELD_KINDS).optional(),
    mask: z.enum(MASK_KINDS).optional(),
    timeline: z
      .object({
        order: z.number().int().min(1).max(20),
        label: z.string().trim().min(1).max(60),
        reached_when: scalar.optional(),
      })
      .strict()
      .optional()
      .describe(
        'Marks this field as a hop in the money timeline. The hop is reached when the value equals reached_when, or, without it, when the value is present and not false.',
      ),
  })
  .openapi('ToolResponseField');

export const toolDefinitionSchema = z
  .object({
    name: snakeKey,
    description: z.string().trim().min(10).max(600),
    connection: kebabKey,
    request: z
      .object({
        method: z.literal('GET'),
        path: pathTemplate,
        query: z.record(z.string().regex(/^[A-Za-z0-9_.-]{1,40}$/), queryBindingSchema).optional(),
      })
      .strict(),
    inputs: z.record(snakeKey, toolInputSchema),
    response: z.object({
      example: jsonRecord,
      fields: z.array(toolResponseFieldSchema).min(1).max(100),
      max_bytes: z.number().int().min(1024).max(1_048_576).default(65_536),
      cache_seconds: z.number().int().min(0).max(3600).default(0),
    }),
    limits: z
      .object({
        timeout_ms: z.number().int().min(100).max(30_000).default(8000),
        per_minute: z.number().int().min(1).max(600).default(60),
      })
      .default({ timeout_ms: 8000, per_minute: 60 }),
    health: z
      .object({
        probe_input: z.record(snakeKey, scalar),
        interval_seconds: z.number().int().min(60).max(86_400).default(300),
      })
      .optional(),
  })
  .superRefine((tool, ctx) => {
    for (const [queryName, binding] of Object.entries(tool.request.query ?? {})) {
      if ('input' in binding && !tool.inputs[binding.input]) {
        ctx.addIssue({
          code: 'custom',
          path: ['request', 'query', queryName],
          message: `The query value uses input ${binding.input} but there is no input with that name.`,
        });
      }
    }
    for (const match of tool.request.path.matchAll(/\{([a-z][a-z0-9_]*)\}/g)) {
      const name = match[1] ?? '';
      if (!tool.inputs[name]) {
        ctx.addIssue({
          code: 'custom',
          path: ['request', 'path'],
          message: `The path uses {${name}} but there is no input with that name.`,
        });
      }
    }
  })
  .openapi('ToolDefinition');

export const toolHealthSchema = z
  .object({
    state: z.enum(TOOL_HEALTH_STATES),
    latency_ms: z.number().int().nullable(),
    last_checked_at: epochMs.nullable(),
    consecutive_failures: z.number().int().nonnegative(),
    consecutive_passes: z.number().int().nonnegative(),
    drift: z.boolean(),
    drift_detail: z.string().nullable(),
  })
  .openapi('ToolHealth');

export const toolCheckSchema = z
  .object({
    id: z.string(),
    checked_at: epochMs,
    ok: z.boolean(),
    latency_ms: z.number().int().nullable(),
    drift: z.boolean(),
    error: z.string().nullable(),
    source: z.enum(['probe', 'investigation']),
  })
  .openapi('ToolCheck');

export const toolSummarySchema = z
  .object({
    id: z.string(),
    name: snakeKey,
    description: z.string(),
    connection: z.string(),
    status: z.enum(DEFINITION_STATUSES),
    current_version: z.number().int(),
    current_version_id: z.string(),
    health: toolHealthSchema,
    updated_at: epochMs,
  })
  .openapi('ToolSummary');

export const toolVersionSchema = z
  .object({
    id: z.string(),
    version: z.number().int().positive(),
    definition: toolDefinitionSchema,
    definition_hash: sha256Hex,
    created_by: z.string(),
    created_at: epochMs,
  })
  .openapi('ToolVersion');

export const toolDetailSchema = z
  .object({
    id: z.string(),
    name: snakeKey,
    status: z.enum(DEFINITION_STATUSES),
    current: toolVersionSchema,
    versions: z.array(
      z.object({
        id: z.string(),
        version: z.number().int(),
        created_by: z.string(),
        created_at: epochMs,
      }),
    ),
    health: toolHealthSchema,
    recent_checks: z.array(toolCheckSchema).max(100),
  })
  .openapi('ToolDetail');

export const createToolBodySchema = z
  .object({ definition: toolDefinitionSchema })
  .openapi('CreateToolBody');

export const updateToolBodySchema = z
  .object({ definition: toolDefinitionSchema })
  .openapi('PublishToolVersionBody');

export const toolTestBodySchema = z
  .object({
    input: z.record(snakeKey, scalar).default({}),
    sample_case: z.record(z.string(), scalar).default({}),
  })
  .openapi('ToolTestBody');

export const toolTestResultSchema = z
  .object({
    ok: z.boolean(),
    status: z.number().int().nullable(),
    latency_ms: z.number().int(),
    bytes: z.number().int(),
    masked_response: z.unknown(),
    drift: z.array(z.object({ path: z.string(), problem: z.string() })),
    error: z.string().nullable(),
  })
  .openapi('ToolTestResult');

export const importCurlBodySchema = z
  .object({
    curl: z.string().trim().min(10).max(4000),
    connection: z.string().min(1),
    sample_input: z.record(z.string(), scalar).default({}),
  })
  .openapi('ImportCurlBody');

export const importCurlResultSchema = z
  .object({
    draft: toolDefinitionSchema,
    suggested_masks: z.array(
      z.object({ path: z.string(), mask: z.enum(MASK_KINDS), reason: z.string() }),
    ),
    warnings: z.array(z.string()),
  })
  .openapi('ImportCurlResult');

export const toolCheckResultSchema = z
  .object({
    ok: z.boolean(),
    latency_ms: z.number().int(),
    drift: z.boolean(),
    error: z.string().nullable(),
  })
  .openapi('ToolCheckResult');
