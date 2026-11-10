import { z } from '@hono/zod-openapi';
import { epochMs, kebabKey, snakeKey } from './primitives';

export const intakeMappingEntrySchema = z
  .object({
    target: snakeKey,
    path: z
      .string()
      .regex(/^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+|\[\d+\])*$/)
      .openapi({ example: 'data.customer.email' }),
    default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  })
  .openapi('IntakeMappingEntry');

export const intakeEndpointSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    case_type: kebabKey,
    mapping: z.array(intakeMappingEntrySchema).min(1).max(40),
    idempotency_path: z.string().nullable(),
    event_filter: z.object({ path: z.string(), equals: z.string() }).nullable(),
    url: z.string(),
    created_at: epochMs,
  })
  .openapi('IntakeEndpoint');

export const createIntakeEndpointBodySchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    case_type: kebabKey,
    mapping: z.array(intakeMappingEntrySchema).min(1).max(40),
    idempotency_path: z.string().max(200).optional(),
    event_filter: z.object({ path: z.string().max(200), equals: z.string().max(100) }).optional(),
  })
  .openapi('CreateIntakeEndpointBody');

export const createdIntakeEndpointSchema = z
  .object({ endpoint: intakeEndpointSchema, signing_secret: z.string() })
  .openapi('CreatedIntakeEndpoint');

export const intakeMappingPreviewBodySchema = z
  .object({
    case_type: kebabKey,
    mapping: z.array(intakeMappingEntrySchema).min(1).max(40),
    payload: z.record(z.string(), z.unknown()),
  })
  .openapi('IntakeMappingPreviewBody');

export const intakeMappingPreviewSchema = z
  .object({
    intake: z.record(z.string(), z.unknown()),
    errors: z.array(z.object({ field: z.string(), message: z.string() })),
  })
  .openapi('IntakeMappingPreview');

export const csvImportBodySchema = z
  .object({
    case_type: kebabKey,
    csv: z.string().min(1).max(2_000_000),
    column_map: z.record(snakeKey, z.string()).default({}),
  })
  .openapi('CsvImportBody');

export const csvImportResultSchema = z
  .object({
    created: z.number().int().nonnegative(),
    duplicates: z.number().int().nonnegative(),
    rejected: z.array(z.object({ row: z.number().int(), message: z.string() })),
  })
  .openapi('CsvImportResult');
