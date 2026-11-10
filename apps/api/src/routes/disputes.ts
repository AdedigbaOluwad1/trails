import { createRoute } from '@hono/zod-openapi';
import { ID_PREFIXES, MS_PER_HOUR, SLA_HOURS } from '@trails/shared';
import { caseFileKey } from '../agent/caseFile';
import { newId } from '../db/ids';
import { COMMON_ERRORS, HttpError, errorResponse } from '../errors';
import { requirePermission } from '../middleware/auth';
import {
  findOpenDisputeForTransaction,
  insertDispute,
  listDisputes,
  updateDispute,
} from '../db/repos/disputes';
import { getTransactionById } from '../db/repos/transactions';
import { toDisputeListItem } from '../presenters/disputes';
import { idParam } from '../schemas/common';
import {
  caseFileSchema,
  chainVerificationSchema,
  createDisputeBodySchema,
  disputeSummarySchema,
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

const createRouteDef = createRoute({
  method: 'post',
  path: '/disputes',
  tags: ['Disputes'],
  summary: 'Open a dispute',
  middleware: [requirePermission('cases.act')],
  request: {
    body: { required: true, content: { 'application/json': { schema: createDisputeBodySchema } } },
  },
  responses: {
    201: {
      description: 'The new dispute, queued for investigation',
      content: { 'application/json': { schema: disputeSummarySchema } },
    },
    400: COMMON_ERRORS[400],
    401: COMMON_ERRORS[401],
    403: errorResponse('Not allowed to act on cases'),
    404: errorResponse('Transaction not found'),
    409: errorResponse('An open dispute already exists for the transaction'),
    500: COMMON_ERRORS[500],
  },
});

function disputeNotFound(id: string) {
  return new HttpError(404, 'not_found', `Dispute ${id} was not found`);
}

export const disputes = createRouter();

disputes.use('/disputes', requirePermission('cases.view'));
disputes.use('/disputes/*', requirePermission('cases.view'));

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

disputes.openapi(createRouteDef, async (c) => {
  const body = c.req.valid('json');
  const db = c.get('db');

  const transaction = await getTransactionById(db, body.transaction_id);
  if (!transaction) {
    throw new HttpError(404, 'not_found', `Transaction ${body.transaction_id} was not found`);
  }
  const open = await findOpenDisputeForTransaction(db, c.get('scope'), transaction.id);
  if (open) {
    throw new HttpError(
      409,
      'dispute_exists',
      'An open dispute already exists for this transaction',
      {
        dispute_id: open.id,
      },
    );
  }

  const now = Date.now();
  const id = newId(ID_PREFIXES.dispute, now);
  await insertDispute(db, c.get('scope'), {
    id,
    transactionId: transaction.id,
    customerId: transaction.customerId,
    reasonCode: body.reason_code,
    customerNotes: body.customer_notes || null,
    amountMinor: transaction.amountMinor,
    status: 'queued',
    slaDueAt: now + SLA_HOURS * MS_PER_HOUR,
    createdAt: now,
    updatedAt: now,
  });
  try {
    await c.get('enqueue')(id);
  } catch {
    console.error(JSON.stringify({ level: 'error', msg: 'enqueue_failed', dispute_id: id }));
    await updateDispute(db, c.get('scope'), id, { status: 'failed' }, Date.now());
  }

  const detail = await loadDisputeDetail(db, c.get('scope'), id, c.env.AI_PROFILES);
  if (!detail) throw new HttpError(500, 'internal_error', 'Dispute could not be read back');
  return c.json(detail.body.dispute, 201);
});

disputes.openapi(verifyRoute, async (c) => {
  const { id } = c.req.valid('param');
  const result = await loadVerification(c.get('db'), c.get('scope'), id);
  if (!result) throw disputeNotFound(id);
  return c.json(result, 200);
});
