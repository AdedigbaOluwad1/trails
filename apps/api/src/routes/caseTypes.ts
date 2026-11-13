import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { errorResponse, COMMON_ERRORS } from '../errors';
import { requirePermission } from '../middleware/auth';
import {
  caseTypeDetailSchema,
  caseTypeSummarySchema,
  caseTypeVersionSchema,
  createCaseTypeBodySchema,
  publishCaseTypeBodySchema,
} from '../schemas/caseTypes';
import { idPathParam } from '../schemas/primitives';
import { simulateBodySchema, simulationResultSchema } from '../schemas/simulator';
import { simulateRules } from '../services/simulator';
import {
  createCaseType,
  getCaseTypeDetail,
  listAllCaseTypes,
  publishCaseTypeVersion,
  type CaseTypeServiceDeps,
} from '../services/caseTypes';
import type { HonoEnv } from '../types';
import { createRouter } from './router';

const caseTypeId = idPathParam('ct_01J9Z');
const read = [requirePermission('cases.view')];
const write = [requirePermission('settings.edit')];
const forbidden = errorResponse('Only admins manage case types');
const notAllowed = errorResponse('Not allowed');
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
  path: '/case-types',
  operationId: 'listCaseTypes',
  tags: ['Case types'],
  summary: 'List case types',
  middleware: read,
  responses: {
    200: json(
      'Case types',
      z.object({ items: z.array(caseTypeSummarySchema) }).openapi('CaseTypeList'),
    ),
    401: COMMON_ERRORS[401],
    403: notAllowed,
  },
});

const createRouteDef = createRoute({
  method: 'post',
  path: '/case-types',
  operationId: 'createCaseType',
  tags: ['Case types'],
  summary: 'Create a case type and publish its first version',
  middleware: write,
  request: { body: body(createCaseTypeBodySchema) },
  responses: {
    201: json('The case type', caseTypeDetailSchema),
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    403: forbidden,
    409: errorResponse('A case type with that key exists'),
  },
});

const getRoute = createRoute({
  method: 'get',
  path: '/case-types/{id}',
  operationId: 'getCaseType',
  tags: ['Case types'],
  summary: 'A case type with its current version and history',
  middleware: read,
  request: { params: caseTypeId },
  responses: {
    200: json('The case type', caseTypeDetailSchema),
    401: COMMON_ERRORS[401],
    403: notAllowed,
    404: notFound,
  },
});

const publishRoute = createRoute({
  method: 'post',
  path: '/case-types/{id}/versions',
  operationId: 'publishCaseTypeVersion',
  tags: ['Case types'],
  summary: 'Publish a new immutable version',
  middleware: write,
  request: { params: caseTypeId, body: body(publishCaseTypeBodySchema) },
  responses: {
    201: json('The version', caseTypeVersionSchema),
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    403: forbidden,
    404: notFound,
    409: errorResponse('Another version was published first'),
  },
});

const simulateRoute = createRoute({
  method: 'post',
  path: '/case-types/{id}/simulate',
  operationId: 'simulateCaseTypeRules',
  tags: ['Case types'],
  summary: 'Replay a draft rule set over past investigations',
  middleware: write,
  request: { params: caseTypeId, body: body(simulateBodySchema) },
  responses: {
    200: json('Which dispositions would change', simulationResultSchema),
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    403: forbidden,
    404: notFound,
  },
});

function deps(c: Context<HonoEnv>): CaseTypeServiceDeps {
  return { db: c.get('db'), scope: c.get('scope'), actor: c.get('user').email };
}

export const caseTypes = createRouter()
  .openapi(listRoute, async (c) => c.json({ items: await listAllCaseTypes(deps(c)) }, 200))
  .openapi(createRouteDef, async (c) =>
    c.json(await createCaseType(deps(c), c.req.valid('json').definition), 201),
  )
  .openapi(getRoute, async (c) =>
    c.json(await getCaseTypeDetail(deps(c), c.req.valid('param').id), 200),
  )
  .openapi(publishRoute, async (c) =>
    c.json(
      await publishCaseTypeVersion(
        deps(c),
        c.req.valid('param').id,
        c.req.valid('json').definition,
      ),
      201,
    ),
  )
  .openapi(simulateRoute, async (c) => {
    const input = c.req.valid('json');
    return c.json(
      await simulateRules({ db: c.get('db'), scope: c.get('scope') }, c.req.valid('param').id, {
        draft: input.draft,
        limit: input.limit,
        since: input.since,
        fxRates: await c.get('config').get('policy.fx_rates'),
      }),
      200,
    );
  });
