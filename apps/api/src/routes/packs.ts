import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { COMMON_ERRORS, errorResponse } from '../errors';
import { requirePermission } from '../middleware/auth';
import {
  importPackBodySchema,
  importPackResultSchema,
  packSummarySchema,
} from '../schemas/caseTypes';
import { kebabKey } from '../schemas/primitives';
import { importPack, listAllPacks, type PackServiceDeps } from '../services/packs';
import type { HonoEnv } from '../types';
import { createRouter } from './router';

const guard = [requirePermission('settings.edit')];
const forbidden = errorResponse('Only admins import packs');
const packKey = z.object({
  key: kebabKey.openapi({ param: { name: 'key', in: 'path' }, example: 'failed-withdrawal' }),
});
const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { 'application/json': { schema } },
});

const listRoute = createRoute({
  method: 'get',
  path: '/packs',
  operationId: 'listPacks',
  tags: ['Packs'],
  summary: 'Packs that can be imported',
  middleware: guard,
  responses: {
    200: json('Packs', z.object({ items: z.array(packSummarySchema) }).openapi('PackList')),
    401: COMMON_ERRORS[401],
    403: forbidden,
  },
});

const importRoute = createRoute({
  method: 'post',
  path: '/packs/{key}/import',
  operationId: 'importPack',
  tags: ['Packs'],
  summary: 'Import a pack: its tools and its case type',
  middleware: guard,
  request: {
    params: packKey,
    body: { required: true, content: { 'application/json': { schema: importPackBodySchema } } },
  },
  responses: {
    201: json('What was created', importPackResultSchema),
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    403: forbidden,
    404: errorResponse('Not found'),
    409: errorResponse('A connection the pack needs is missing'),
  },
});

function deps(c: Context<HonoEnv>): PackServiceDeps {
  return {
    db: c.get('db'),
    scope: c.get('scope'),
    actor: c.get('user').email,
    provisionDemoConnection: false,
  };
}

export const packs = createRouter()
  .openapi(listRoute, async (c) => c.json({ items: await listAllPacks(deps(c)) }, 200))
  .openapi(importRoute, async (c) =>
    c.json(
      await importPack(
        deps(c),
        c.req.valid('param').key,
        c.req.valid('json').connection_map,
        c.req.valid('json').probe_sample,
      ),
      201,
    ),
  );
