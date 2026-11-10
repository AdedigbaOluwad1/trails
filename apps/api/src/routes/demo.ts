import { createRoute } from '@hono/zod-openapi';
import { COMMON_ERRORS, errorResponse } from '../errors';
import { requirePermission } from '../middleware/auth';
import { demoSubmitBodySchema, demoSubmitResultSchema, evalResponseSchema } from '../schemas/demo';
import { evaluateDemoCases, submitDemoCases } from '../services/demo';
import { createRouter } from './router';

const submitRoute = createRoute({
  method: 'post',
  path: '/demo/submit',
  tags: ['Demo'],
  summary: 'Create disputes from unused demo cases',
  middleware: [requirePermission('demo.use')],
  request: {
    body: { required: true, content: { 'application/json': { schema: demoSubmitBodySchema } } },
  },
  responses: {
    200: {
      description: 'The disputes that were created and queued',
      content: { 'application/json': { schema: demoSubmitResultSchema } },
    },
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    403: errorResponse('Demo tools are for admins'),
    500: COMMON_ERRORS[500],
  },
});

const evalRoute = createRoute({
  method: 'get',
  path: '/demo/eval',
  tags: ['Demo'],
  summary: 'Compare agent results with the expected demo outcomes',
  middleware: [requirePermission('demo.use')],
  responses: {
    200: {
      description: 'Expected versus actual classification and disposition',
      content: { 'application/json': { schema: evalResponseSchema } },
    },
    401: COMMON_ERRORS[401],
    403: errorResponse('Demo tools are for admins'),
    500: COMMON_ERRORS[500],
  },
});

export const demo = createRouter()
  .openapi(submitRoute, async (c) =>
    c.json(
      await submitDemoCases(c.get('db'), c.get('scope'), c.get('enqueue'), c.req.valid('json')),
      200,
    ),
  )
  .openapi(evalRoute, async (c) =>
    c.json(await evaluateDemoCases(c.get('db'), c.get('scope')), 200),
  );
