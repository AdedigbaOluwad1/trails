import { createRoute } from '@hono/zod-openapi';
import { COMMON_ERRORS, errorResponse } from '../errors';
import { requirePermission } from '../middleware/auth';
import {
  insightsQuerySchema,
  insightsSchema,
  integritySchema,
  overviewSchema,
} from '../schemas/insights';
import { computeInsights, computeIntegrity, computeOverview } from '../services/dashboard';
import { canViewSensitive } from '../services/caseView';
import { sessionPermissions } from '../services/session';
import { createRouter } from './router';

const overviewRoute = createRoute({
  method: 'get',
  path: '/overview',
  tags: ['Insights'],
  summary: 'Queue, totals and seven-day trends for the overview screen',
  middleware: [requirePermission('cases.view')],
  responses: {
    200: {
      description: 'Overview data',
      content: { 'application/json': { schema: overviewSchema } },
    },
    401: COMMON_ERRORS[401],
    403: errorResponse('Not allowed to view cases'),
    500: COMMON_ERRORS[500],
  },
});

const insightsRoute = createRoute({
  method: 'get',
  path: '/insights',
  tags: ['Insights'],
  summary: 'Performance of the agent and the team over a period',
  middleware: [requirePermission('cases.view')],
  request: { query: insightsQuerySchema },
  responses: {
    200: {
      description: 'Insights data',
      content: { 'application/json': { schema: insightsSchema } },
    },
    401: COMMON_ERRORS[401],
    403: errorResponse('Not allowed to view cases'),
    400: COMMON_ERRORS[400],
    500: COMMON_ERRORS[500],
  },
});

const integrityRoute = createRoute({
  method: 'get',
  path: '/audit/integrity',
  tags: ['Audit'],
  summary: 'Verify the hash chain of the most recent investigations',
  middleware: [requirePermission('audit.view')],
  responses: {
    200: {
      description: 'Integrity check result',
      content: { 'application/json': { schema: integritySchema } },
    },
    401: COMMON_ERRORS[401],
    403: errorResponse('Not allowed to view the audit log'),
    500: COMMON_ERRORS[500],
  },
});

export const insights = createRouter()
  .openapi(overviewRoute, async (c) =>
    c.json(
      await computeOverview(
        c.get('db'),
        c.get('scope'),
        Date.now(),
        canViewSensitive(sessionPermissions(c.get('user').role)),
      ),
      200,
    ),
  )
  .openapi(insightsRoute, async (c) => {
    const { days } = c.req.valid('query');
    return c.json(
      await computeInsights(
        c.get('db'),
        c.get('scope'),
        Date.now(),
        days,
        canViewSensitive(sessionPermissions(c.get('user').role)),
      ),
      200,
    );
  })
  .openapi(integrityRoute, async (c) =>
    c.json(await computeIntegrity(c.get('db'), c.get('scope'), Date.now()), 200),
  );
