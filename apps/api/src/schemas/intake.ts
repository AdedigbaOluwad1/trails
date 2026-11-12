import { z } from '@hono/zod-openapi';
import { epochMs, kebabKey, snakeKey } from './primitives';

const payloadPath = z
  .string()
  .regex(/^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+|\[\d+\])*$/)
  .openapi({ example: 'data.customer.email' });

export const INTAKE_TRANSFORMS = ['trim', 'lowercase', 'uppercase', 'number'] as const;

export const intakeMappingEntrySchema = z
  .object({
    target: snakeKey,
    path: payloadPath,
    default: z.union([z.string(), z.number(), z.boolean()]).optional(),
    transform: z.enum(INTAKE_TRANSFORMS).optional().openapi({
      description:
        'Applied to the value read from the path: trim, lowercase, uppercase, or number (digits with commas or spaces become a number).',
    }),
    join: z
      .object({
        path: payloadPath,
        separator: z.string().max(10).optional(),
      })
      .optional()
      .openapi({ description: 'A second path whose value is appended after the separator.' }),
  })
  .openapi('IntakeMappingEntry');

const mappingList = z.array(intakeMappingEntrySchema).min(1).max(80);

export const intakeRouteSchema = z
  .object({
    path: payloadPath,
    equals: z.string().max(100),
    case_type: kebabKey,
    mapping: mappingList.optional().openapi({
      description: "Used instead of the endpoint's mapping for payloads that take this route.",
    }),
  })
  .openapi('IntakeRoute');

const routeList = z.array(intakeRouteSchema).max(10);

export const intakeEndpointSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    case_type: kebabKey,
    mapping: mappingList,
    routes: routeList,
    idempotency_path: z.string().nullable(),
    event_filter: z.object({ path: z.string(), equals: z.string() }).nullable(),
    url: z.string(),
    created_at: epochMs,
  })
  .openapi('IntakeEndpoint');

export const createIntakeEndpointBodySchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    case_type: kebabKey.openapi({ description: 'The case type for payloads no route matches.' }),
    mapping: mappingList,
    routes: routeList.optional().openapi({
      description:
        'Checked in order. The first route whose path equals the value picks the case type.',
    }),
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
    mapping: mappingList,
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
