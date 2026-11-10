import { createRoute, z } from '@hono/zod-openapi';
import { COMMON_ERRORS, errorResponse } from '../errors';
import { requireApiKey } from '../middleware/auth';
import { requirePermission } from '../middleware/auth';
import { caseTraceSchema, createCaseBodySchema, createCaseResultSchema } from '../schemas/cases';
import { getCaseTrace } from '../services/caseTrace';
import { createCase } from '../services/cases';
import { createRouter } from './router';

const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { 'application/json': { schema } },
});

const createCaseRoute = createRoute({
  method: 'post',
  path: '/cases',
  operationId: 'createCase',
  tags: ['Cases'],
  summary: 'Create a case. Repeating the idempotency key returns the first case',
  middleware: [requireApiKey],
  request: {
    headers: z.object({
      'idempotency-key': z
        .string()
        .min(8)
        .max(120)
        .openapi({
          param: { name: 'idempotency-key', in: 'header' },
          example: 'dispute-evt-8841',
        }),
    }),
    body: {
      required: true,
      content: { 'application/json': { schema: createCaseBodySchema } },
    },
  },
  responses: {
    200: json('The case from an earlier call with the same key', createCaseResultSchema),
    201: json('The case was created', createCaseResultSchema),
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    409: errorResponse('The key was used with different content'),
  },
});

const traceRoute = createRoute({
  method: 'get',
  path: '/cases/{id}/trace',
  operationId: 'getCaseTrace',
  tags: ['Cases'],
  summary: 'The masked investigation trace for a case',
  middleware: [requirePermission('cases.view')],
  request: { params: z.object({ id: z.string().min(1).max(64) }) },
  responses: {
    200: json('The latest investigation steps', caseTraceSchema),
    401: COMMON_ERRORS[401],
    403: errorResponse('Not permitted'),
    404: errorResponse('That case does not exist'),
  },
});

export const caseRoutes = createRouter()
  .openapi(traceRoute, async (c) =>
    c.json(await getCaseTrace(c.get('db'), c.get('scope'), c.req.valid('param').id), 200),
  )
  .openapi(createCaseRoute, async (c) => {
    const body = c.req.valid('json');
    const result = await createCase(
      {
        db: c.get('db'),
        scope: c.get('scope'),
        onCreated: (id) => c.get('enqueueCase')(c.get('scope'), id),
      },
      {
        caseType: body.case_type,
        externalRef: body.external_ref,
        intake: body.intake,
        idempotencyKey: c.req.valid('header')['idempotency-key'],
      },
    );
    return c.json(result, result.created ? 201 : 200);
  });
