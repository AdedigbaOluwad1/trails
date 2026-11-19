import { ROLE_PERMISSIONS } from '@trails/shared';
import { createRoute } from '@hono/zod-openapi';
import { COMMON_ERRORS } from '../errors';
import { sessionSchema } from '../schemas/access';
import { mfaEnrolled } from '../services/mfa';
import { buildSession } from '../services/session';
import { createRouter } from './router';
import { deploymentMode } from '../security/egress';

const route = createRoute({
  method: 'get',
  path: '/session',
  operationId: 'getSession',
  tags: ['Session'],
  summary: 'Who is signed in, their plane, role and permissions',
  responses: {
    200: {
      description: 'The signed-in session',
      content: { 'application/json': { schema: sessionSchema } },
    },
    401: COMMON_ERRORS[401],
  },
});

export const session = createRouter().openapi(route, async (c) => {
  const user = c.get('user');
  if (user.plane === 'platform') {
    return c.json(
      {
        plane: 'platform' as const,
        user: {
          id: user.email,
          name: user.name ?? user.email,
          email: user.email,
          role: 'platform_operator' as const,
        },
        workspace: null,
        permissions: [...ROLE_PERMISSIONS.platform_operator],
        mfa_verified: user.mfaVerified === true,
        mfa_enrolled: await mfaEnrolled(c.get('db'), user.email),
        must_change_password: false,
        expires_at: user.sessionExpiresAt ?? Date.now() + 60 * 60 * 1000,
        deployment_mode: deploymentMode(),
      },
      200,
    );
  }
  const built = await buildSession(c.get('db'), c.get('scope'), user, Date.now());
  return c.json(
    {
      ...built,
      mfa_verified: user.mfaVerified !== false,
      mfa_enrolled: await mfaEnrolled(c.get('db'), user.email),
      deployment_mode: deploymentMode(),
    },
    200,
  );
});
