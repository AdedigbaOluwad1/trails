import { createRoute, z } from '@hono/zod-openapi';
import { deleteCookie, setCookie } from 'hono/cookie';
import { SESSION_COOKIE, SESSION_TTL_MS, issueSession } from '../auth/adminSession';
import { COMMON_ERRORS, HttpError, errorResponse } from '../errors';
import { adminLogin } from '../services/adminLogin';
import { PLATFORM_SESSION_MS } from '../auth/platform';
import { beginEnrolment, confirmCode, regenerateRecoveryCodes } from '../services/mfa';
import { credentialHashOf } from '../services/passwords';
import { MIN_PASSWORD_LENGTH, changeOwnPassword } from '../services/passwords';
import { createRouter } from './router';

const loginBody = z
  .object({ email: z.string().email().max(254), password: z.string().min(1).max(200) })
  .openapi('AdminLogin');

const loginResult = z
  .object({
    email: z.string(),
    name: z.string(),
    expires_at: z.number().int(),
    mfa: z.enum(['none', 'enroll', 'verify']),
  })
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

const mfaVerifyResult = z
  .object({
    recovery_codes: z.array(z.string()).nullable(),
    recovery_remaining: z.number().int().nonnegative(),
  })
  .openapi('MfaVerifyResult');

const recoveryCodes = createRoute({
  method: 'post',
  path: '/auth/mfa/recovery-codes',
  operationId: 'regenerateRecoveryCodes',
  tags: ['Session'],
  summary: 'Make a new set of recovery codes. The old ones stop working',
  responses: {
    200: {
      description: 'Ten new single-use codes. Shown once.',
      content: {
        'application/json': {
          schema: z.object({ recovery_codes: z.array(z.string()) }).openapi('RecoveryCodes'),
        },
      },
    },
    401: errorResponse('Confirm your second factor first'),
    409: errorResponse('No second factor has been set up'),
  },
});

const mfaSetup = createRoute({
  method: 'post',
  path: '/auth/mfa/setup',
  operationId: 'setupMfa',
  tags: ['Session'],
  summary: 'Start setting up an authenticator app',
  responses: {
    200: {
      description: 'The key to add to the authenticator app. Shown once.',
      content: {
        'application/json': {
          schema: z.object({ secret: z.string(), otpauth_url: z.string() }).openapi('MfaSetup'),
        },
      },
    },
    409: errorResponse('A second factor is already set up'),
  },
});

const mfaVerify = createRoute({
  method: 'post',
  path: '/auth/mfa/verify',
  operationId: 'verifyMfa',
  tags: ['Session'],
  summary: 'Confirm an authenticator code and finish signing in',
  request: {
    body: {
      content: {
        'application/json': {
          schema: z
            .object({ code: z.string().regex(/^(?:\d{6}|[A-Za-z0-9]{5}-?[A-Za-z0-9]{5})$/) })
            .openapi('MfaCode'),
        },
      },
      required: true,
    },
  },
  responses: {
    200: {
      description:
        'Second factor confirmed. The session cookie is replaced. Recovery codes are included the first time only.',
      content: { 'application/json': { schema: mfaVerifyResult } },
    },
    400: COMMON_ERRORS[400],
    401: errorResponse('The code is not right'),
    409: errorResponse('No second factor has been set up'),
    429: errorResponse('Too many wrong codes'),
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
    const now = Date.now();
    const session = await adminLogin(c.get('db'), c.env, body, now);
    setCookie(c, SESSION_COOKIE, session.token, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: c.env.AUTH_MODE !== 'dev',
      path: '/',
      maxAge: Math.floor((session.expiresAt - now) / 1000),
    });
    return c.json(
      { email: session.email, name: session.name, expires_at: session.expiresAt, mfa: session.mfa },
      200,
    );
  })
  .openapi(changePassword, async (c) => {
    const now = Date.now();
    const user = c.get('user');
    const nextHash = await changeOwnPassword(c.get('db'), user, c.req.valid('json'), now);
    if (c.env.SESSION_SECRET) {
      const session = await issueSession(c.env.SESSION_SECRET, user.email, nextHash, now, {
        mfa: user.mfaVerified !== false,
        ttlMs: user.plane === 'platform' ? PLATFORM_SESSION_MS : SESSION_TTL_MS,
      });
      setCookie(c, SESSION_COOKIE, session.token, {
        httpOnly: true,
        sameSite: 'Lax',
        secure: c.env.AUTH_MODE !== 'dev',
        path: '/',
        maxAge: Math.floor((session.expiresAt - now) / 1000),
      });
    }
    return c.body(null, 204);
  })
  .openapi(mfaSetup, async (c) =>
    c.json(await beginEnrolment(c.get('db'), c.env, c.get('user').email, Date.now()), 200),
  )
  .openapi(mfaVerify, async (c) => {
    const now = Date.now();
    const user = c.get('user');
    const result = await confirmCode(c.get('db'), c.env, user.email, c.req.valid('json').code, now);
    if (c.env.SESSION_SECRET) {
      const hash = await credentialHashOf(c.get('db'), user);
      const session = await issueSession(c.env.SESSION_SECRET, user.email, hash, now, {
        mfa: true,
        ttlMs: user.plane === 'platform' ? PLATFORM_SESSION_MS : SESSION_TTL_MS,
      });
      setCookie(c, SESSION_COOKIE, session.token, {
        httpOnly: true,
        sameSite: 'Lax',
        secure: c.env.AUTH_MODE !== 'dev',
        path: '/',
        maxAge: Math.floor((session.expiresAt - now) / 1000),
      });
    }
    return c.json(result, 200);
  })
  .openapi(recoveryCodes, async (c) => {
    const user = c.get('user');
    if (user.mfaVerified === false) {
      throw new HttpError(401, 'mfa_required', 'Enter your authenticator code to continue.');
    }
    return c.json(await regenerateRecoveryCodes(c.get('db'), user.email, Date.now()), 200);
  })
  .openapi(logout, (c) => {
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.body(null, 204);
  });
