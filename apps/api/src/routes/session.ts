import { createRoute } from '@hono/zod-openapi';
import { COMMON_ERRORS } from '../errors';
import { sessionSchema } from '../schemas/access';
import { buildSession } from '../services/session';
import { createRouter } from './router';

const route = createRoute({
  method: 'get',
  path: '/session',
  operationId: 'getSession',
  tags: ['Session'],
  summary: 'Who is signed in, their plane, role and permissions',
  responses: {
    200: {
      description: 'The signed-in session',
      content: { 'application/json': { schema: sessionSchema } },
    },
    401: COMMON_ERRORS[401],
  },
});

export const session = createRouter().openapi(route, async (c) =>
  c.json(await buildSession(c.get('db'), c.get('scope'), c.get('user'), Date.now()), 200),
);
