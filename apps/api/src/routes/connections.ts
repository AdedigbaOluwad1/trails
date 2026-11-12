import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { COMMON_ERRORS, errorResponse } from '../errors';
import { requirePermission } from '../middleware/auth';
import {
  connectionSchema,
  connectionTestResultSchema,
  createConnectionBodySchema,
  setSecretBodySchema,
  updateConnectionBodySchema,
} from '../schemas/connections';
import { idPathParam } from '../schemas/primitives';
import {
  createConnection,
  getOneConnection,
  listAllConnections,
  patchConnection,
  removeConnection,
  replaceSecret,
  testConnection,
  type ConnectionServiceDeps,
} from '../services/connections';
import type { HonoEnv } from '../types';
import { createRouter } from './router';

const connectionId = idPathParam('con_01J9Z');
const guard = [requirePermission('settings.edit')];
const forbidden = errorResponse('Only admins manage connections');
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
  path: '/connections',
  operationId: 'listConnections',
  tags: ['Connections'],
  summary: 'List connections. Secrets are never returned',
  middleware: guard,
  responses: {
    200: json(
      'Connections',
      z.object({ items: z.array(connectionSchema) }).openapi('ConnectionList'),
    ),
    401: COMMON_ERRORS[401],
    403: forbidden,
  },
});

const createConnectionRoute = createRoute({
  method: 'post',
  path: '/connections',
  operationId: 'createConnection',
  tags: ['Connections'],
  summary: 'Create a connection with its host allow-list and credential',
  middleware: guard,
  request: { body: body(createConnectionBodySchema) },
  responses: {
    201: json('The connection', connectionSchema),
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    403: forbidden,
    409: errorResponse('A connection with that name exists'),
    503: errorResponse('Secret storage is not configured'),
  },
});

const getRoute = createRoute({
  method: 'get',
  path: '/connections/{id}',
  operationId: 'getConnection',
  tags: ['Connections'],
  summary: 'One connection',
  middleware: guard,
  request: { params: connectionId },
  responses: {
    200: json('The connection', connectionSchema),
    401: COMMON_ERRORS[401],
    403: forbidden,
    404: notFound,
  },
});

const updateRoute = createRoute({
  method: 'patch',
  path: '/connections/{id}',
  operationId: 'updateConnection',
  tags: ['Connections'],
  summary: 'Change the name, base URL, test path, allow-list or auth header name',
  middleware: guard,
  request: { params: connectionId, body: body(updateConnectionBodySchema) },
  responses: {
    200: json('The connection', connectionSchema),
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    403: forbidden,
    404: notFound,
  },
});

const deleteRoute = createRoute({
  method: 'delete',
  path: '/connections/{id}',
  operationId: 'deleteConnection',
  tags: ['Connections'],
  summary: 'Delete a connection that no tool refers to',
  middleware: guard,
  request: { params: connectionId },
  responses: {
    204: { description: 'Deleted' },
    401: COMMON_ERRORS[401],
    403: forbidden,
    404: notFound,
    409: errorResponse('Tools still refer to this connection'),
  },
});

const secretRoute = createRoute({
  method: 'put',
  path: '/connections/{id}/secret',
  operationId: 'setConnectionSecret',
  tags: ['Connections'],
  summary: 'Replace the stored credential. Write-only',
  middleware: guard,
  request: { params: connectionId, body: body(setSecretBodySchema) },
  responses: {
    204: { description: 'Stored' },
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    403: forbidden,
    404: notFound,
    409: errorResponse('This connection does not use a credential'),
    503: errorResponse('Secret storage is not configured'),
  },
});

const testRoute = createRoute({
  method: 'post',
  path: '/connections/{id}/test',
  operationId: 'testConnection',
  tags: ['Connections'],
  summary: 'Check that the host is reachable with the stored credential',
  middleware: guard,
  request: { params: connectionId },
  responses: {
    200: json('The result', connectionTestResultSchema),
    401: COMMON_ERRORS[401],
    403: forbidden,
    404: notFound,
  },
});

function deps(c: Context<HonoEnv>): ConnectionServiceDeps {
  return {
    db: c.get('db'),
    scope: c.get('scope'),
    masterKey: c.env.SECRETS_MASTER_KEY,
    fetch: c.get('fetchFn'),
  };
}

export const connections = createRouter()
  .openapi(listRoute, async (c) => c.json({ items: await listAllConnections(deps(c)) }, 200))
  .openapi(createConnectionRoute, async (c) =>
    c.json(await createConnection(deps(c), c.req.valid('json')), 201),
  )
  .openapi(getRoute, async (c) =>
    c.json(await getOneConnection(deps(c), c.req.valid('param').id), 200),
  )
  .openapi(updateRoute, async (c) =>
    c.json(await patchConnection(deps(c), c.req.valid('param').id, c.req.valid('json')), 200),
  )
  .openapi(deleteRoute, async (c) => {
    await removeConnection(deps(c), c.req.valid('param').id);
    return c.body(null, 204);
  })
  .openapi(secretRoute, async (c) => {
    await replaceSecret(deps(c), c.req.valid('param').id, c.req.valid('json').secret);
    return c.body(null, 204);
  })
  .openapi(testRoute, async (c) =>
    c.json(await testConnection(deps(c), c.req.valid('param').id), 200),
  );
