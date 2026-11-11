import { createRoute, z } from '@hono/zod-openapi';
import { COMMON_ERRORS, errorResponse } from '../errors';
import { requirePermission } from '../middleware/auth';
import {
  inviteStaffBodySchema,
  invitedStaffSchema,
  mfaResetBodySchema,
  mfaResetResultSchema,
  passwordResetSchema,
  staffIdParam,
  staffMemberSchema,
  updateStaffBodySchema,
} from '../schemas/team';
import { resetStaffMfa } from '../services/mfa';
import { resetStaffPassword } from '../services/passwords';
import { changeRole, changeStatus, inviteStaff, listTeam } from '../services/team';
import { createRouter } from './router';

const failures = {
  401: COMMON_ERRORS[401],
  403: errorResponse('Only admins manage the team'),
  500: COMMON_ERRORS[500],
} as const;

const listRoute = createRoute({
  method: 'get',
  path: '/team',
  tags: ['Team'],
  summary: 'List the team',
  middleware: [requirePermission('team.manage')],
  responses: {
    200: {
      description: 'Everyone with access, active first',
      content: { 'application/json': { schema: z.array(staffMemberSchema) } },
    },
    ...failures,
  },
});

const inviteRoute = createRoute({
  method: 'post',
  path: '/team',
  tags: ['Team'],
  summary: 'Invite someone to the team',
  middleware: [requirePermission('team.manage')],
  request: {
    body: { required: true, content: { 'application/json': { schema: inviteStaffBodySchema } } },
  },
  responses: {
    201: {
      description: 'The invited person and their one-time password, shown once',
      content: { 'application/json': { schema: invitedStaffSchema } },
    },
    400: COMMON_ERRORS[400],
    409: errorResponse('That email or staff ID is already in use'),
    ...failures,
  },
});

const updateRoute = createRoute({
  method: 'patch',
  path: '/team/{id}',
  tags: ['Team'],
  summary: 'Change someone’s role or suspend or restore them',
  middleware: [requirePermission('team.manage')],
  request: {
    params: staffIdParam,
    body: { required: true, content: { 'application/json': { schema: updateStaffBodySchema } } },
  },
  responses: {
    200: {
      description: 'The person after the change',
      content: { 'application/json': { schema: staffMemberSchema } },
    },
    400: COMMON_ERRORS[400],
    404: errorResponse('Not on the team'),
    409: errorResponse('Not allowed: your own account, or the last active admin'),
    ...failures,
  },
});

const resetRoute = createRoute({
  method: 'post',
  path: '/team/{id}/password-reset',
  tags: ['Team'],
  summary: 'Give someone a new one-time password',
  middleware: [requirePermission('team.manage')],
  request: { params: staffIdParam },
  responses: {
    200: {
      description: 'The new one-time password, shown once',
      content: { 'application/json': { schema: passwordResetSchema } },
    },
    404: errorResponse('Not on the team'),
    409: errorResponse('Not allowed: your own account'),
    ...failures,
  },
});

const mfaResetRoute = createRoute({
  method: 'post',
  path: '/team/{id}/mfa-reset',
  operationId: 'resetStaffMfa',
  tags: ['Team'],
  summary: 'Reset someone’s second factor so they set up a new authenticator',
  middleware: [requirePermission('team.manage')],
  request: {
    params: staffIdParam,
    body: { required: true, content: { 'application/json': { schema: mfaResetBodySchema } } },
  },
  responses: {
    200: {
      description: 'The second factor was removed and their sessions ended',
      content: { 'application/json': { schema: mfaResetResultSchema } },
    },
    400: COMMON_ERRORS[400],
    404: errorResponse('Not on the team'),
    409: errorResponse('Not allowed: your own account, or the person has no second factor'),
    ...failures,
  },
});

export const team = createRouter()
  .openapi(listRoute, async (c) => c.json(await listTeam(c.get('db'), c.get('scope')), 200))
  .openapi(inviteRoute, async (c) =>
    c.json(
      await inviteStaff(c.get('db'), c.get('scope'), c.get('user').email, c.req.valid('json')),
      201,
    ),
  )
  .openapi(resetRoute, async (c) =>
    c.json(
      await resetStaffPassword(
        c.get('db'),
        c.get('scope'),
        c.get('user').email,
        c.req.valid('param').id,
      ),
      200,
    ),
  )
  .openapi(mfaResetRoute, async (c) =>
    c.json(
      await resetStaffMfa(
        c.get('db'),
        c.get('scope'),
        c.get('user').email,
        c.req.valid('param').id,
        c.req.valid('json').reason,
      ),
      200,
    ),
  )
  .openapi(updateRoute, async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const actor = c.get('user').email;
    const member =
      'role' in body
        ? await changeRole(c.get('db'), c.get('scope'), actor, id, body.role)
        : await changeStatus(c.get('db'), c.get('scope'), actor, id, body.status);
    return c.json(member, 200);
  });
