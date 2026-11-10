import { createRoute, z } from '@hono/zod-openapi';
import { COMMON_ERRORS, errorResponse } from '../errors';
import { requireApiKey } from '../middleware/auth';
import { createCaseBodySchema, createCaseResultSchema } from '../schemas/cases';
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

export const caseRoutes = createRouter().openapi(createCaseRoute, async (c) => {
  const body = c.req.valid('json');
  const result = await createCase(
    { db: c.get('db'), scope: c.get('scope') },
    {
      caseType: body.case_type,
      externalRef: body.external_ref,
      intake: body.intake,
      idempotencyKey: c.req.valid('header')['idempotency-key'],
    },
  );
  return c.json(result, result.created ? 201 : 200);
});
