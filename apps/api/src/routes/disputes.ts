import { createRoute } from '@hono/zod-openapi';
import { caseFileKey } from '../agent/caseFile';
import { COMMON_ERRORS, HttpError, errorResponse } from '../errors';
import { requireWorkspacePermission } from '../middleware/auth';
import { listDisputes } from '../db/repos/disputes';
import { toDisputeListItem } from '../presenters/disputes';
import { idParam } from '../schemas/common';
import {
  caseFileSchema,
  chainVerificationSchema,
  disputeDetailSchema,
  disputePageSchema,
  listDisputesQuerySchema,
  traceQuerySchema,
  traceResponseSchema,
} from '../schemas/disputes';
import {
  buildCaseFile,
  loadDisputeDetail,
  loadTrace,
  loadVerification,
} from '../services/disputeView';
import { createRouter } from './router';

const notFoundResponse = errorResponse('Dispute not found');
const CASE_FILE_CONTENT_TYPE = 'application/json';

const listRoute = createRoute({
  method: 'get',
  path: '/disputes',
  tags: ['Disputes'],
  summary: 'List disputes',
  request: { query: listDisputesQuerySchema },
  responses: {
    200: {
      description: 'A page of disputes',
      content: { 'application/json': { schema: disputePageSchema } },
    },
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    500: COMMON_ERRORS[500],
  },
});

const detailRoute = createRoute({
  method: 'get',
  path: '/disputes/{id}',
  tags: ['Disputes'],
  summary: 'Get a dispute',
  request: { params: idParam },
  responses: {
    200: {
      description: 'The dispute with its transaction, customer and latest investigation',
      content: { 'application/json': { schema: disputeDetailSchema } },
    },
    401: COMMON_ERRORS[401],
    404: notFoundResponse,
    500: COMMON_ERRORS[500],
  },
});

const traceRoute = createRoute({
  method: 'get',
  path: '/disputes/{id}/trace',
  tags: ['Disputes'],
  summary: 'Get the reasoning trace of the latest investigation',
  request: { params: idParam, query: traceQuerySchema },
  responses: {
    200: {
      description: 'Steps after the given sequence number',
      content: { 'application/json': { schema: traceResponseSchema } },
    },
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    404: notFoundResponse,
    500: COMMON_ERRORS[500],
  },
});

const caseFileRoute = createRoute({
  method: 'get',
  path: '/disputes/{id}/case-file',
  tags: ['Disputes'],
  summary: 'Download the case file',
  request: { params: idParam },
  responses: {
    200: {
      description: 'JSON snapshot of the case',
      content: { [CASE_FILE_CONTENT_TYPE]: { schema: caseFileSchema } },
    },
    401: COMMON_ERRORS[401],
    404: notFoundResponse,
    500: COMMON_ERRORS[500],
  },
});

const verifyRoute = createRoute({
  method: 'get',
  path: '/disputes/{id}/verify',
  tags: ['Disputes'],
  summary: 'Verify the audit chain of the latest investigation',
  request: { params: idParam },
  responses: {
    200: {
      description: 'Whether every recorded step still matches its hash chain',
      content: { 'application/json': { schema: chainVerificationSchema } },
    },
    401: COMMON_ERRORS[401],
    404: notFoundResponse,
    500: COMMON_ERRORS[500],
  },
});

function disputeNotFound(id: string) {
  return new HttpError(404, 'not_found', `Dispute ${id} was not found`);
}

export const disputes = createRouter();

disputes.use('/disputes', requireWorkspacePermission('cases.view_content'));
disputes.use('/disputes/*', requireWorkspacePermission('cases.view_content'));

disputes.openapi(listRoute, async (c) => {
  const query = c.req.valid('query');
  const result = await listDisputes(c.get('db'), c.get('scope'), query);
  return c.json({ ...result, items: result.items.map(toDisputeListItem) }, 200);
});

disputes.openapi(detailRoute, async (c) => {
  const { id } = c.req.valid('param');
  const detail = await loadDisputeDetail(c.get('db'), c.get('scope'), id, c.env.AI_PROFILES);
  if (!detail) throw disputeNotFound(id);
  return c.json(detail.body, 200);
});

disputes.openapi(traceRoute, async (c) => {
  const { id } = c.req.valid('param');
  const { after_seq } = c.req.valid('query');
  const trace = await loadTrace(c.get('db'), c.get('scope'), id, after_seq, c.env.AI_PROFILES);
  if (!trace) throw disputeNotFound(id);
  return c.json(trace, 200);
});

disputes.openapi(caseFileRoute, async (c) => {
  const { id } = c.req.valid('param');
  const db = c.get('db');
  const stored = c.env.EVIDENCE ? await c.env.EVIDENCE.get(caseFileKey(c.get('scope'), id)) : null;
  const file = stored
    ? ((await stored.json()) as NonNullable<Awaited<ReturnType<typeof buildCaseFile>>>)
    : await buildCaseFile(db, c.get('scope'), id, Date.now(), c.env.AI_PROFILES);
  if (!file) throw disputeNotFound(id);
  c.header('content-disposition', `attachment; filename="case-${id}.json"`);
  return c.json(file, 200);
});

disputes.openapi(verifyRoute, async (c) => {
  const { id } = c.req.valid('param');
  const result = await loadVerification(c.get('db'), c.get('scope'), id);
  if (!result) throw disputeNotFound(id);
  return c.json(result, 200);
});
