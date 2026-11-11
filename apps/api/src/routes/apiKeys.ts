import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { COMMON_ERRORS, errorResponse } from '../errors';
import { requirePermission } from '../middleware/auth';
import { idPathParam } from '../schemas/primitives';
import { apiKeySchema, createApiKeyBodySchema, createdApiKeySchema } from '../schemas/settings';
import { createApiKey, listAllApiKeys, revokeKey, type ApiKeyDeps } from '../services/apiKeys';
import type { HonoEnv } from '../types';
import { createRouter } from './router';

const guard = [requirePermission('settings.edit')];
const forbidden = errorResponse('Only admins manage API keys');
const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { 'application/json': { schema } },
});

const listRoute = createRoute({
  method: 'get',
  path: '/settings/api-keys',
  operationId: 'listApiKeys',
  tags: ['Settings'],
  summary: 'API keys. The secret is never returned after creation',
  middleware: guard,
  responses: {
    200: json('API keys', z.object({ items: z.array(apiKeySchema) }).openapi('ApiKeyList')),
    401: COMMON_ERRORS[401],
    403: forbidden,
  },
});

const createRouteDef = createRoute({
  method: 'post',
  path: '/settings/api-keys',
  operationId: 'createApiKey',
  tags: ['Settings'],
  summary: 'Create an API key. The secret is shown once',
  middleware: guard,
  request: {
    body: { required: true, content: { 'application/json': { schema: createApiKeyBodySchema } } },
  },
  responses: {
    201: json('The key and its secret', createdApiKeySchema),
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    403: forbidden,
  },
});

const revokeRoute = createRoute({
  method: 'delete',
  path: '/settings/api-keys/{id}',
  operationId: 'revokeApiKey',
  tags: ['Settings'],
  summary: 'Revoke an API key',
  middleware: guard,
  request: { params: idPathParam('key_01J9Z') },
  responses: {
    204: { description: 'Revoked' },
    401: COMMON_ERRORS[401],
    403: forbidden,
    404: errorResponse('Not found'),
  },
});

function deps(c: Context<HonoEnv>): ApiKeyDeps {
  return { db: c.get('db'), scope: c.get('scope'), actor: c.get('user').email };
}

export const apiKeys = createRouter()
  .openapi(listRoute, async (c) => c.json({ items: await listAllApiKeys(deps(c)) }, 200))
  .openapi(createRouteDef, async (c) =>
    c.json(await createApiKey(deps(c), c.req.valid('json').name), 201),
  )
  .openapi(revokeRoute, async (c) => {
    await revokeKey(deps(c), c.req.valid('param').id);
    return c.body(null, 204);
  });
