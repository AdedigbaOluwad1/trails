import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { COMMON_ERRORS, errorResponse } from '../errors';
import { requirePermission } from '../middleware/auth';
import { createCaseResultSchema } from '../schemas/cases';
import {
  createIntakeEndpointBodySchema,
  createdIntakeEndpointSchema,
  csvImportBodySchema,
  csvImportResultSchema,
  intakeEndpointSchema,
  intakeMappingPreviewBodySchema,
  intakeMappingPreviewSchema,
} from '../schemas/intake';
import { jsonRecord } from '../schemas/primitives';
import {
  createIntakeEndpoint,
  importCsv,
  listAllIntakeEndpoints,
  previewMapping,
  receiveWebhook,
  type IntakeDeps,
} from '../services/intakeEndpoints';
import type { HonoEnv } from '../types';
import { createRouter } from './router';

const guard = [requirePermission('settings.edit')];
const forbidden = errorResponse('Only admins manage intake');
const notFound = errorResponse('Not found');
const body = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { 'application/json': { schema } },
});
const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { 'application/json': { schema } },
});

const listRoute = createRoute({
  method: 'get',
  path: '/intake-endpoints',
  operationId: 'listIntakeEndpoints',
  tags: ['Intake'],
  summary: 'Inbound endpoints that map a provider payload to a case',
  middleware: guard,
  responses: {
    200: json(
      'Endpoints',
      z.object({ items: z.array(intakeEndpointSchema) }).openapi('IntakeEndpointList'),
    ),
    401: COMMON_ERRORS[401],
    403: forbidden,
  },
});

const createRouteDef = createRoute({
  method: 'post',
  path: '/intake-endpoints',
  operationId: 'createIntakeEndpoint',
  tags: ['Intake'],
  summary: 'Create an inbound endpoint with a field mapping. The signing secret is shown once',
  middleware: guard,
  request: { body: body(createIntakeEndpointBodySchema) },
  responses: {
    201: json('The endpoint and its signing secret', createdIntakeEndpointSchema),
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    403: forbidden,
    404: notFound,
    409: errorResponse('An endpoint with that name exists'),
    503: errorResponse('Secret storage is not configured'),
  },
});

const previewRoute = createRoute({
  method: 'post',
  path: '/intake-endpoints/preview',
  operationId: 'previewIntakeMapping',
  tags: ['Intake'],
  summary: 'Show what a sample payload would map to, without creating a case',
  middleware: guard,
  request: { body: body(intakeMappingPreviewBodySchema) },
  responses: {
    200: json('The mapped intake and any problems', intakeMappingPreviewSchema),
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    403: forbidden,
    404: notFound,
  },
});

const receiveRoute = createRoute({
  method: 'post',
  path: '/intake/{endpoint_id}',
  operationId: 'receiveIntakeWebhook',
  tags: ['Intake'],
  summary: 'Receive a provider webhook and map it to a case',
  request: {
    params: z.object({
      endpoint_id: z
        .string()
        .min(1)
        .openapi({ param: { name: 'endpoint_id', in: 'path' }, example: 'ine_01J9Z' }),
    }),
    headers: z.object({
      'x-trails-signature': z
        .string()
        .optional()
        .openapi({
          param: { name: 'x-trails-signature', in: 'header' },
          example: 'sha256=3f1c...',
        }),
    }),
    body: { required: false, content: { 'application/json': { schema: jsonRecord } } },
  },
  responses: {
    200: json('The case from an earlier delivery', createCaseResultSchema),
    201: json('The case was created', createCaseResultSchema),
    202: json(
      'The event was valid but does not match the filter',
      z.object({ ignored: z.literal(true) }).openapi('IntakeIgnored'),
    ),
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    404: notFound,
    409: errorResponse('The delivery conflicts with an earlier one'),
  },
});

const csvRoute = createRoute({
  method: 'post',
  path: '/cases/import-csv',
  operationId: 'importCasesCsv',
  tags: ['Cases'],
  summary: 'Create cases from a CSV backlog',
  middleware: guard,
  request: { body: body(csvImportBodySchema) },
  responses: {
    200: json('How many rows were created, repeated or rejected', csvImportResultSchema),
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    403: forbidden,
    404: notFound,
  },
});

function deps(c: Context<HonoEnv>): IntakeDeps {
  return {
    db: c.get('db'),
    scope: c.get('scope'),
    masterKey: c.env.SECRETS_MASTER_KEY,
    actor: c.get('user').email,
  };
}

export const intake = createRouter()
  .openapi(listRoute, async (c) => c.json({ items: await listAllIntakeEndpoints(deps(c)) }, 200))
  .openapi(createRouteDef, async (c) => {
    const input = c.req.valid('json');
    return c.json(
      await createIntakeEndpoint(deps(c), {
        name: input.name,
        caseType: input.case_type,
        mapping: input.mapping,
        routes: input.routes,
        idempotencyPath: input.idempotency_path,
        eventFilter: input.event_filter,
      }),
      201,
    );
  })
  .openapi(previewRoute, async (c) => {
    const input = c.req.valid('json');
    return c.json(
      await previewMapping(deps(c), {
        caseType: input.case_type,
        mapping: input.mapping,
        payload: input.payload,
      }),
      200,
    );
  })
  .openapi(csvRoute, async (c) => {
    const input = c.req.valid('json');
    return c.json(
      await importCsv(
        { ...deps(c), onCreated: (id) => c.get('enqueueCase')(c.get('scope'), id) },
        {
          caseType: input.case_type,
          csv: input.csv,
          columnMap: input.column_map,
        },
      ),
      200,
    );
  });

export const intakeWebhook = createRouter().openapi(receiveRoute, async (c) => {
  const raw = await c.req.text();
  const result = await receiveWebhook(
    {
      db: c.get('db'),
      masterKey: c.env.SECRETS_MASTER_KEY,
      onCreated: c.get('enqueueCase'),
    },
    c.req.valid('param').endpoint_id,
    raw,
    c.req.valid('header')['x-trails-signature'],
  );
  if ('ignored' in result) return c.json(result, 202);
  return c.json(result, result.created ? 201 : 200);
});
