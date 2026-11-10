import { createRoute } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { COMMON_ERRORS, errorResponse } from '../errors';
import { requirePermission } from '../middleware/auth';
import { idParam } from '../schemas/common';
import {
  approveBodySchema,
  escalateBodySchema,
  messageBodySchema,
  overrideBodySchema,
} from '../schemas/actions';
import { disputeDetailSchema } from '../schemas/disputes';
import * as actions from '../services/analystActions';
import type { HonoEnv } from '../types';
import { createRouter } from './router';

const ok = (description: string) => ({
  description,
  content: { 'application/json': { schema: disputeDetailSchema } },
});

const failures = {
  400: COMMON_ERRORS[400],
  401: COMMON_ERRORS[401],
  403: errorResponse('Not allowed to act on cases'),
  404: errorResponse('Dispute not found'),
  409: errorResponse('The action is not allowed in the current state'),
  500: COMMON_ERRORS[500],
} as const;

const json = <T extends object>(schema: T) => ({
  required: true as const,
  content: { 'application/json': { schema } },
});

const approveRoute = createRoute({
  method: 'post',
  path: '/disputes/{id}/approve',
  tags: ['Actions'],
  summary: 'Approve the agent recommendation',
  middleware: [requirePermission('cases.act')],
  request: { params: idParam, body: json(approveBodySchema) },
  responses: { 200: ok('The dispute after the recommendation was applied'), ...failures },
});

const overrideRoute = createRoute({
  method: 'post',
  path: '/disputes/{id}/override',
  tags: ['Actions'],
  summary: 'Override the agent recommendation',
  middleware: [requirePermission('cases.act')],
  request: { params: idParam, body: json(overrideBodySchema) },
  responses: { 200: ok('The dispute after the override was applied'), ...failures },
});

const escalateRoute = createRoute({
  method: 'post',
  path: '/disputes/{id}/escalate',
  tags: ['Actions'],
  summary: 'Escalate a dispute',
  middleware: [requirePermission('cases.act')],
  request: { params: idParam, body: json(escalateBodySchema) },
  responses: { 200: ok('The escalated dispute'), ...failures },
});

const messageRoute = createRoute({
  method: 'patch',
  path: '/disputes/{id}/message',
  tags: ['Actions'],
  summary: 'Edit the draft customer message',
  middleware: [requirePermission('cases.act')],
  request: { params: idParam, body: json(messageBodySchema) },
  responses: { 200: ok('The dispute with the edited message'), ...failures },
});

const retryRoute = createRoute({
  method: 'post',
  path: '/disputes/{id}/retry',
  tags: ['Actions'],
  summary: 'Retry a failed investigation',
  middleware: [requirePermission('cases.act')],
  request: { params: idParam },
  responses: { 200: ok('The dispute, queued again'), ...failures },
});

async function actionContext(c: Context<HonoEnv>): Promise<actions.ActionContext> {
  return {
    db: c.get('db'),
    scope: c.get('scope'),
    actor: c.get('user').email,
    bucket: c.env.EVIDENCE,
    aiProfilesJson: c.env.AI_PROFILES,
    duplicateWindowMinutes: await c.get('config').get('agent.duplicate_window_minutes'),
    enqueue: c.get('enqueue'),
  };
}

export const analystActions = createRouter()
  .openapi(approveRoute, async (c) => {
    const { id } = c.req.valid('param');
    return c.json(await actions.approve(await actionContext(c), id, c.req.valid('json')), 200);
  })
  .openapi(overrideRoute, async (c) => {
    const { id } = c.req.valid('param');
    return c.json(await actions.override(await actionContext(c), id, c.req.valid('json')), 200);
  })
  .openapi(escalateRoute, async (c) => {
    const { id } = c.req.valid('param');
    return c.json(await actions.escalate(await actionContext(c), id, c.req.valid('json')), 200);
  })
  .openapi(messageRoute, async (c) => {
    const { id } = c.req.valid('param');
    return c.json(await actions.editMessage(await actionContext(c), id, c.req.valid('json')), 200);
  })
  .openapi(retryRoute, async (c) => {
    const { id } = c.req.valid('param');
    return c.json(await actions.retry(await actionContext(c), id), 200);
  });
