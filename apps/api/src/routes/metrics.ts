import { createRoute } from '@hono/zod-openapi';
import { COMMON_ERRORS, errorResponse } from '../errors';
import { requirePermission } from '../middleware/auth';
import { metricsSchema } from '../schemas/metrics';
import { computeMetrics } from '../services/metrics';
import { createRouter } from './router';

const route = createRoute({
  method: 'get',
  path: '/metrics',
  tags: ['Metrics'],
  summary: 'Dashboard metrics',
  middleware: [requirePermission('cases.view')],
  responses: {
    200: {
      description: 'Aggregate metrics',
      content: { 'application/json': { schema: metricsSchema } },
    },
    401: COMMON_ERRORS[401],
    403: errorResponse('Not allowed to view cases'),
    500: COMMON_ERRORS[500],
  },
});

export const metrics = createRouter().openapi(route, async (c) =>
  c.json(await computeMetrics(c.get('db'), c.get('scope'), Date.now()), 200),
);
