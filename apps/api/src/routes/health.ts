import { createRoute, z } from '@hono/zod-openapi';
import { COMMON_ERRORS } from '../errors';
import { APP_VERSION } from '../version';
import { createRouter } from './router';

const healthSchema = z.object({ ok: z.boolean(), version: z.string() }).openapi('Health');

const route = createRoute({
  method: 'get',
  path: '/health',
  tags: ['System'],
  summary: 'Health check',
  responses: {
    200: {
      description: 'The API is up',
      content: { 'application/json': { schema: healthSchema } },
    },
    500: COMMON_ERRORS[500],
  },
});

export const health = createRouter().openapi(route, (c) =>
  c.json({ ok: true, version: APP_VERSION }, 200),
);
