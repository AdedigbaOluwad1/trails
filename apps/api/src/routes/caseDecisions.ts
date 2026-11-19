import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { answerInquiry, approveAction, rejectAction } from '../actions/executor';
import { COMMON_ERRORS, errorResponse, HttpError } from '../errors';
import { requireWorkspacePermission } from '../middleware/auth';
import {
  actionSchema,
  answerInquiryBodySchema,
  approveActionBodySchema,
  rejectActionBodySchema,
} from '../schemas/actionDefs';
import {
  approvalPageSchema,
  approvalQueueQuerySchema,
  caseNoteBodySchema,
  caseNoteSchema,
  caseViewSchema,
  escalateCaseBodySchema,
  overrideCaseBodySchema,
  revealBodySchema,
  revealResultSchema,
} from '../schemas/cases';
import { getActionView, listApprovals } from '../services/approvals';
import { addNote, escalateCase, overrideCase, revealValue } from '../services/caseDecisions';
import { assertCaseContentVisible, getCaseView } from '../services/caseView';
import { getCaseAction } from '../db/repos/caseActions';
import { getCaseById } from '../db/repos/cases';
import { sessionPermissions } from '../services/session';
import type { HonoEnv } from '../types';
import { createRouter } from './router';

const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { 'application/json': { schema } },
});

const body = <T extends z.ZodType>(schema: T) => ({
  required: true as const,
  content: { 'application/json': { schema } },
});

const idParam = z.object({ id: z.string().min(1).max(64) });

const failures = {
  401: COMMON_ERRORS[401],
  403: errorResponse('Not permitted'),
  404: errorResponse('Not found'),
  409: errorResponse('Not allowed in the current state'),
} as const;

function deps(c: Context<HonoEnv>) {
  const db = c.get('db');
  const scope = c.get('scope');
  return {
    db,
    scope,
    masterKey: c.env.SECRETS_MASTER_KEY,
    fetch: c.get('fetchFn'),
    actor: c.get('user').email,
  };
}

const caseView = (c: Context<HonoEnv>, id: string) =>
  getCaseView(c.get('db'), c.get('scope'), id, sessionPermissions(c.get('user').role));

const assertCaseVisible = (c: Context<HonoEnv>, caseId: string) =>
  assertCaseContentVisible(
    c.get('db'),
    c.get('scope'),
    caseId,
    sessionPermissions(c.get('user').role),
  );

async function assertActionVisible(c: Context<HonoEnv>, actionId: string) {
  const action = await getCaseAction(c.get('db'), c.get('scope'), actionId);
  if (action) await assertCaseVisible(c, action.caseId);
}

const listApprovalsRoute = createRoute({
  method: 'get',
  path: '/approvals',
  operationId: 'listApprovals',
  tags: ['Approvals'],
  summary: 'Actions waiting for approval, and shadow actions',
  middleware: [requireWorkspacePermission('actions.decide')],
  request: { query: approvalQueueQuerySchema },
  responses: { 200: json('One page of actions', approvalPageSchema), ...failures },
});

const getActionRoute = createRoute({
  method: 'get',
  path: '/actions/{id}',
  operationId: 'getAction',
  tags: ['Approvals'],
  summary: 'One action with the exact payload and its events',
  middleware: [requireWorkspacePermission('cases.view_content')],
  request: { params: idParam },
  responses: { 200: json('The action', actionSchema), ...failures },
});

const approveRoute = createRoute({
  method: 'post',
  path: '/actions/{id}/approve',
  operationId: 'approveAction',
  tags: ['Approvals'],
  summary: 'Approve an action so it is delivered',
  middleware: [requireWorkspacePermission('actions.decide')],
  request: { params: idParam, body: body(approveActionBodySchema) },
  responses: { 200: json('The action after approval', actionSchema), ...failures },
});

const rejectRoute = createRoute({
  method: 'post',
  path: '/actions/{id}/reject',
  operationId: 'rejectAction',
  tags: ['Approvals'],
  summary: 'Reject an action. A reason is required',
  middleware: [requireWorkspacePermission('actions.decide')],
  request: { params: idParam, body: body(rejectActionBodySchema) },
  responses: { 200: json('The action after rejection', actionSchema), ...failures },
});

const answerRoute = createRoute({
  method: 'post',
  path: '/actions/{id}/answer',
  operationId: 'answerInquiry',
  tags: ['Approvals'],
  summary: 'Record the answer to an inquiry with an outside party; the investigation continues',
  middleware: [requireWorkspacePermission('actions.decide')],
  request: { params: idParam, body: body(answerInquiryBodySchema) },
  responses: { 200: json('The inquiry after the answer', actionSchema), ...failures },
});

const overrideRoute = createRoute({
  method: 'post',
  path: '/cases/{id}/override',
  operationId: 'overrideCaseDecision',
  tags: ['Cases'],
  summary: 'Replace the proposed outcome. A reason is required',
  middleware: [requireWorkspacePermission('decisions.override')],
  request: { params: idParam, body: body(overrideCaseBodySchema) },
  responses: { 200: json('The case after the override', caseViewSchema), ...failures },
});

const escalateRoute = createRoute({
  method: 'post',
  path: '/cases/{id}/escalate',
  operationId: 'escalateCase',
  tags: ['Cases'],
  summary: 'Escalate a case. Support can only request',
  middleware: [requireWorkspacePermission('cases.view_status')],
  request: { params: idParam, body: body(escalateCaseBodySchema) },
  responses: { 200: json('The case after escalation', caseViewSchema), ...failures },
});

const noteRoute = createRoute({
  method: 'post',
  path: '/cases/{id}/notes',
  operationId: 'addCaseNote',
  tags: ['Cases'],
  summary: 'Add a staff note',
  middleware: [requireWorkspacePermission('cases.note')],
  request: { params: idParam, body: body(caseNoteBodySchema) },
  responses: { 201: json('The note', caseNoteSchema), ...failures },
});

const revealRoute = createRoute({
  method: 'post',
  path: '/cases/{id}/reveal',
  operationId: 'revealCaseValue',
  tags: ['Cases'],
  summary: 'Reveal one masked value. Needs a reason and is logged',
  middleware: [requireWorkspacePermission('values.reveal')],
  request: { params: idParam, body: body(revealBodySchema) },
  responses: { 200: json('The value', revealResultSchema), ...failures },
});

export const caseDecisionRoutes = createRouter()
  .openapi(listApprovalsRoute, async (c) =>
    c.json(
      await listApprovals(
        c.get('db'),
        c.get('scope'),
        c.req.valid('query'),
        sessionPermissions(c.get('user').role),
      ),
      200,
    ),
  )
  .openapi(getActionRoute, async (c) => {
    const { id } = c.req.valid('param');
    await assertActionVisible(c, id);
    return c.json(await getActionView(c.get('db'), c.get('scope'), id), 200);
  })
  .openapi(approveRoute, async (c) => {
    const { id } = c.req.valid('param');
    const { note } = c.req.valid('json');
    await assertActionVisible(c, id);
    const d = deps(c);
    await approveAction(d, id, d.actor, note);
    return c.json(await getActionView(d.db, d.scope, id), 200);
  })
  .openapi(rejectRoute, async (c) => {
    const { id } = c.req.valid('param');
    await assertActionVisible(c, id);
    const d = deps(c);
    await rejectAction(d, id, d.actor, c.req.valid('json').reason);
    return c.json(await getActionView(d.db, d.scope, id), 200);
  })
  .openapi(answerRoute, async (c) => {
    const { id } = c.req.valid('param');
    await assertActionVisible(c, id);
    const d = deps(c);
    const answered = await answerInquiry(d, id, d.actor, c.req.valid('json'));
    const caseRow = await getCaseById(d.db, d.scope, answered.caseId);
    if (caseRow?.state === 'queued') await c.get('enqueueCase')(d.scope, answered.caseId);
    return c.json(await getActionView(d.db, d.scope, id), 200);
  })
  .openapi(overrideRoute, async (c) => {
    const { id } = c.req.valid('param');
    await assertCaseVisible(c, id);
    await overrideCase(
      { ...deps(c), fxRates: await c.get('config').get('policy.fx_rates') },
      id,
      c.req.valid('json'),
    );
    return c.json(await caseView(c, id), 200);
  })
  .openapi(escalateRoute, async (c) => {
    const { id } = c.req.valid('param');
    const permissions = sessionPermissions(c.get('user').role);
    const canDecide = permissions.includes('cases.escalate');
    if (!canDecide && !permissions.includes('cases.escalate_request')) {
      throw new HttpError(403, 'forbidden', 'You do not have permission to do that');
    }
    await escalateCase(deps(c), id, c.req.valid('json'), canDecide);
    return c.json(await caseView(c, id), 200);
  })
  .openapi(noteRoute, async (c) =>
    c.json(await addNote(deps(c), c.req.valid('param').id, c.req.valid('json').note), 201),
  )
  .openapi(revealRoute, async (c) => {
    const { id } = c.req.valid('param');
    await assertCaseVisible(c, id);
    return c.json(await revealValue(deps(c), id, c.req.valid('json')), 200);
  });
