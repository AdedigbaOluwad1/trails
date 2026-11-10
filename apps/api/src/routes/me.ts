import { createRoute, z } from '@hono/zod-openapi';
import { STAFF_ROLES } from '@trails/shared';
import { COMMON_ERRORS, errorResponse } from '../errors';
import { createRouter } from './router';

const meSchema = z
  .object({
    email: z.string(),
    name: z.string(),
    staff_id: z.string(),
    role: z.enum(STAFF_ROLES),
    auth_mode: z.enum(['dev', 'access']),
    signed_in_at: z.number().int().nullable(),
  })
  .openapi('Me');

const route = createRoute({
  method: 'get',
  path: '/me',
  tags: ['System'],
  summary: 'The signed-in user',
  responses: {
    200: {
      description: 'The signed-in user, their role and how they signed in',
      content: { 'application/json': { schema: meSchema } },
    },
    401: COMMON_ERRORS[401],
    403: errorResponse('No access, or the account is suspended'),
    500: COMMON_ERRORS[500],
  },
});

export const me = createRouter().openapi(route, (c) => {
  const user = c.get('user');
  return c.json(
    {
      email: user.email,
      name: user.name ?? user.email.split('@')[0] ?? user.email,
      staff_id: user.staffId ?? '000000',
      role: user.role,
      auth_mode: user.authMode ?? 'dev',
      signed_in_at: user.signedInAt ?? null,
    },
    200,
  );
});
