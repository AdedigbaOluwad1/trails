import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { COMMON_ERRORS, errorResponse } from '../errors';
import { requirePermission } from '../middleware/auth';
import { idPathParam } from '../schemas/primitives';
import {
  createToolBodySchema,
  importCurlBodySchema,
  importCurlResultSchema,
  toolCheckResultSchema,
  toolTestBodySchema,
  toolTestResultSchema,
  toolDetailSchema,
  toolSummarySchema,
  toolVersionSchema,
  updateToolBodySchema,
} from '../schemas/tools';
import { probeOneTool } from '../health/probe';
import { importFromCurl, testTool } from '../services/curlImport';
import {
  createTool,
  getToolDetail,
  listAllTools,
  publishToolVersion,
  type ToolServiceDeps,
} from '../services/tools';
import type { HonoEnv } from '../types';
import { createRouter } from './router';

const toolId = idPathParam('tol_01J9Z');
const read = [requirePermission('cases.view')];
const write = [requirePermission('settings.edit')];
const forbidden = errorResponse('Only admins manage tools');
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
  path: '/tools',
  operationId: 'listTools',
  tags: ['Tools'],
  summary: 'List tools with their health',
  middleware: read,
  responses: {
    200: json('Tools', z.object({ items: z.array(toolSummarySchema) }).openapi('ToolList')),
    401: COMMON_ERRORS[401],
    403: errorResponse('Not allowed'),
  },
});

const createRouteDef = createRoute({
  method: 'post',
  path: '/tools',
  operationId: 'createTool',
  tags: ['Tools'],
  summary: 'Create a tool from a definition',
  middleware: write,
  request: { body: body(createToolBodySchema) },
  responses: {
    201: json('The tool', toolDetailSchema),
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    403: forbidden,
    409: errorResponse('A tool with that name exists'),
  },
});

const getRoute = createRoute({
  method: 'get',
  path: '/tools/{id}',
  operationId: 'getTool',
  tags: ['Tools'],
  summary: 'Tool definition, versions, health and recent checks',
  middleware: read,
  request: { params: toolId },
  responses: {
    200: json('The tool', toolDetailSchema),
    401: COMMON_ERRORS[401],
    403: errorResponse('Not allowed'),
    404: notFound,
  },
});

const publishRoute = createRoute({
  method: 'post',
  path: '/tools/{id}/versions',
  operationId: 'publishToolVersion',
  tags: ['Tools'],
  summary: 'Publish a new immutable version of a tool',
  middleware: write,
  request: { params: toolId, body: body(updateToolBodySchema) },
  responses: {
    201: json('The version', toolVersionSchema),
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    403: forbidden,
    404: notFound,
    409: errorResponse('Another version was published first'),
  },
});

const importRoute = createRoute({
  method: 'post',
  path: '/tools/import-curl',
  operationId: 'importToolFromCurl',
  tags: ['Tools'],
  summary: 'Draft a tool from a cURL command and a sample call',
  middleware: write,
  request: { body: body(importCurlBodySchema) },
  responses: {
    200: json('A draft tool with suggested masks', importCurlResultSchema),
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    403: forbidden,
    404: notFound,
  },
});

const testRoute = createRoute({
  method: 'post',
  path: '/tools/{id}/test',
  operationId: 'testTool',
  tags: ['Tools'],
  summary: 'Run a tool once with a sample input',
  middleware: write,
  request: { params: toolId, body: body(toolTestBodySchema) },
  responses: {
    200: json('The masked result', toolTestResultSchema),
    401: COMMON_ERRORS[401],
    403: forbidden,
    404: notFound,
    429: errorResponse('Too many test calls'),
  },
});

const checkRoute = createRoute({
  method: 'post',
  path: '/tools/{id}/check',
  operationId: 'checkTool',
  tags: ['Tools'],
  summary: 'Run the health check for one tool now',
  middleware: write,
  request: { params: toolId },
  responses: {
    200: json('The check result', toolCheckResultSchema),
    401: COMMON_ERRORS[401],
    403: forbidden,
    404: notFound,
    409: errorResponse('The tool has no check values'),
  },
});

function withoutNulls(record: Record<string, string | number | boolean | null>) {
  return Object.fromEntries(
    Object.entries(record).filter(
      (entry): entry is [string, string | number | boolean] => entry[1] !== null,
    ),
  );
}

function gateway(c: Context<HonoEnv>) {
  const db = c.get('db');
  const scope = c.get('scope');
  return {
    db,
    scope,
    masterKey: c.env.SECRETS_MASTER_KEY,
    fetch: c.get('fetchFn'),
  };
}

function deps(c: Context<HonoEnv>): ToolServiceDeps {
  return { db: c.get('db'), scope: c.get('scope'), actor: c.get('user').email };
}

export const tools = createRouter()
  .openapi(importRoute, async (c) =>
    c.json(
      await importFromCurl(gateway(c), {
        ...c.req.valid('json'),
        sample_input: withoutNulls(c.req.valid('json').sample_input),
      }),
      200,
    ),
  )
  .openapi(checkRoute, async (c) =>
    c.json(await probeOneTool(gateway(c), c.req.valid('param').id), 200),
  )
  .openapi(testRoute, async (c) =>
    c.json(
      await testTool(
        gateway(c),
        c.req.valid('param').id,
        withoutNulls(c.req.valid('json').input),
        withoutNulls(c.req.valid('json').sample_case),
      ),
      200,
    ),
  )
  .openapi(listRoute, async (c) => c.json({ items: await listAllTools(deps(c)) }, 200))
  .openapi(createRouteDef, async (c) =>
    c.json(await createTool(deps(c), c.req.valid('json').definition), 201),
  )
  .openapi(getRoute, async (c) =>
    c.json(await getToolDetail(deps(c), c.req.valid('param').id), 200),
  )
  .openapi(publishRoute, async (c) =>
    c.json(
      await publishToolVersion(deps(c), c.req.valid('param').id, c.req.valid('json').definition),
      201,
    ),
  );
