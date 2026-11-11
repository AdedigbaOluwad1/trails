import { createRoute, z } from '@hono/zod-openapi';
import { deleteCookie, setCookie } from 'hono/cookie';
import { SESSION_COOKIE, SESSION_TTL_MS, issueSession } from '../auth/adminSession';
import { COMMON_ERRORS, errorResponse } from '../errors';
import { adminLogin } from '../services/adminLogin';
import { MIN_PASSWORD_LENGTH, changeOwnPassword } from '../services/passwords';
import { createRouter } from './router';

const loginBody = z
  .object({ email: z.string().email().max(254), password: z.string().min(1).max(200) })
  .openapi('AdminLogin');

const loginResult = z
  .object({ email: z.string(), name: z.string(), expires_at: z.number().int() })
  .openapi('AdminLoginResult');

const passwordBody = z
  .object({
    current_password: z.string().min(1).max(200),
    new_password: z.string().min(MIN_PASSWORD_LENGTH).max(200),
  })
  .openapi('ChangePassword');

const changePassword = createRoute({
  method: 'post',
  path: '/auth/password',
  operationId: 'changePassword',
  tags: ['Session'],
  summary: 'Change your own password',
  request: { body: { content: { 'application/json': { schema: passwordBody } }, required: true } },
  responses: {
    204: { description: 'Password changed' },
    400: COMMON_ERRORS[400],
    401: errorResponse('Your current password is wrong'),
  },
});

const login = createRoute({
  method: 'post',
  path: '/auth/login',
  operationId: 'adminLogin',
  tags: ['Session'],
  summary: 'Sign in with an email and password',
  request: { body: { content: { 'application/json': { schema: loginBody } }, required: true } },
  responses: {
    200: {
      description: 'Signed in. The session cookie is set.',
      content: { 'application/json': { schema: loginResult } },
    },
    400: COMMON_ERRORS[400],
    401: errorResponse('Wrong email or password'),
    503: errorResponse('Admin sign-in is not configured'),
  },
});

const logout = createRoute({
  method: 'post',
  path: '/auth/logout',
  operationId: 'adminLogout',
  tags: ['Session'],
  summary: 'End the admin session',
  responses: { 204: { description: 'Signed out' } },
});

export const adminAuth = createRouter()
  .openapi(login, async (c) => {
    const body = c.req.valid('json');
    const session = await adminLogin(c.get('db'), c.env, body, Date.now());
    setCookie(c, SESSION_COOKIE, session.token, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: c.env.AUTH_MODE !== 'dev',
      path: '/',
      maxAge: SESSION_TTL_MS / 1000,
    });
    return c.json({ email: session.email, name: session.name, expires_at: session.expiresAt }, 200);
  })
  .openapi(changePassword, async (c) => {
    const now = Date.now();
    const user = c.get('user');
    const nextHash = await changeOwnPassword(c.get('db'), user, c.req.valid('json'), now);
    if (c.env.SESSION_SECRET) {
      const session = await issueSession(c.env.SESSION_SECRET, user.email, nextHash, now);
      setCookie(c, SESSION_COOKIE, session.token, {
        httpOnly: true,
        sameSite: 'Lax',
        secure: c.env.AUTH_MODE !== 'dev',
        path: '/',
        maxAge: SESSION_TTL_MS / 1000,
      });
    }
    return c.body(null, 204);
  })
  .openapi(logout, (c) => {
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.body(null, 204);
  });
