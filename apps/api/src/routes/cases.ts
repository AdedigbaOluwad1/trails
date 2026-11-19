import { createRoute, z } from '@hono/zod-openapi';
import { COMMON_ERRORS, errorResponse } from '../errors';
import { createMiddleware } from 'hono/factory';
import { HttpError } from '../errors';
import { requirePermission, requireWorkspacePermission } from '../middleware/auth';
import type { HonoEnv } from '../types';
import {
  caseListQuerySchema,
  casePageSchema,
  caseTraceSchema,
  caseViewSchema,
  createCaseBodySchema,
  createCaseResultSchema,
} from '../schemas/cases';
import {
  assertCaseContentVisible,
  getCaseView,
  listCaseItems,
  retryCase,
} from '../services/caseView';
import { sessionPermissions } from '../services/session';
import { getCaseTrace } from '../services/caseTrace';
import { createCase } from '../services/cases';
import { createRouter } from './router';

const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { 'application/json': { schema } },
});

const apiKeyOrStaff = createMiddleware<HonoEnv>(async (c, next) => {
  if (c.get('apiKeyId')) return next();
  const role = c.get('user')?.role;
  if (!role || !sessionPermissions(role).includes('cases.create')) {
    throw new HttpError(401, 'unauthorized', 'Send an API key as a bearer token.');
  }
  return next();
});

const createCaseRoute = createRoute({
  method: 'post',
  path: '/cases',
  operationId: 'createCase',
  tags: ['Cases'],
  summary: 'Create a case. Repeating the idempotency key returns the first case',
  middleware: [apiKeyOrStaff],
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

const listRoute = createRoute({
  method: 'get',
  path: '/cases',
  operationId: 'listCases',
  tags: ['Cases'],
  summary: 'Case queue with filters',
  middleware: [requireWorkspacePermission('cases.view_status')],
  request: { query: caseListQuerySchema },
  responses: {
    200: json('One page of cases, newest first', casePageSchema),
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    403: errorResponse('Not permitted'),
  },
});

const detailRoute = createRoute({
  method: 'get',
  path: '/cases/{id}',
  operationId: 'getCase',
  tags: ['Cases'],
  summary: 'Case detail. Support receives the reduced view',
  middleware: [requireWorkspacePermission('cases.view_status')],
  request: { params: z.object({ id: z.string().min(1).max(64) }) },
  responses: {
    200: json('The case', caseViewSchema),
    401: COMMON_ERRORS[401],
    403: errorResponse('Not permitted'),
    404: errorResponse('That case does not exist'),
  },
});

const retryRoute = createRoute({
  method: 'post',
  path: '/cases/{id}/retry',
  operationId: 'retryCaseInvestigation',
  tags: ['Cases'],
  summary: 'Start a new investigation attempt',
  middleware: [requireWorkspacePermission('cases.escalate')],
  request: { params: z.object({ id: z.string().min(1).max(64) }) },
  responses: {
    202: json('The case is queued for another attempt', caseViewSchema),
    401: COMMON_ERRORS[401],
    403: errorResponse('Not permitted'),
    404: errorResponse('That case does not exist'),
    409: errorResponse('Only a failed case can be retried'),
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
  .openapi(listRoute, async (c) =>
    c.json(
      await listCaseItems(
        c.get('db'),
        c.get('scope'),
        c.req.valid('query'),
        sessionPermissions(c.get('user').role),
      ),
      200,
    ),
  )
  .openapi(retryRoute, async (c) =>
    c.json(
      await retryCase(
        {
          db: c.get('db'),
          scope: c.get('scope'),
          enqueue: (caseId) => c.get('enqueueCase')(c.get('scope'), caseId),
        },
        c.req.valid('param').id,
        sessionPermissions(c.get('user').role),
      ),
      202,
    ),
  )
  .openapi(detailRoute, async (c) =>
    c.json(
      await getCaseView(
        c.get('db'),
        c.get('scope'),
        c.req.valid('param').id,
        sessionPermissions(c.get('user').role),
      ),
      200,
    ),
  )
  .openapi(traceRoute, async (c) => {
    const id = c.req.valid('param').id;
    const permissions = sessionPermissions(c.get('user').role);
    await assertCaseContentVisible(c.get('db'), c.get('scope'), id, permissions);
    return c.json(
      await getCaseTrace(c.get('db'), c.get('scope'), id, permissions.includes('cases.view_raw')),
      200,
    );
  })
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
