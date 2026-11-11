import { DEMO_WORKSPACE_ID, can, type Permission, type PermissionName } from '@trails/shared';
import { createMiddleware } from 'hono/factory';
import {
  SESSION_COOKIE,
  cookieValue,
  credentialFingerprint,
  readSession,
} from '../auth/adminSession';
import { AccessAuthError, verifyAccessJwt } from '../auth/access';
import { MFA_ALLOWED_PATHS, mfaRequired } from '../auth/mfa';
import { PLATFORM_MFA_HEADER, resolveOperator, type OperatorInput } from '../auth/platform';
import { DEV_EMAIL, resolveStaff } from '../auth/staff';
import { isPlatformPath } from './planes';
import { scopeFor } from '../db/scope';
import { authenticateApiKey } from '../services/apiKeys';
import { assertWorkspaceActive } from '../services/workspaceStatus';
import { sessionPermissions } from '../services/session';
import { HttpError } from '../errors';
import type { AuthUser, HonoEnv } from '../types';

const API_KEY_ROUTES = new Set(['POST /api/v1/cases']);

const SESSION_PATH = '/api/v1/session';

const PASSWORD_PATH = '/api/v1/auth/password';

const RECOVERY_PATH = '/api/v1/auth/mfa/recovery-codes';

const PUBLIC_PATHS = new Set([
  '/api/v1/health',
  '/api/v1/openapi.json',
  '/api/v1/auth/login',
  '/api/v1/auth/logout',
]);

export const DEV_USER: AuthUser = { email: DEV_EMAIL, role: 'admin' };

export const attachScope = createMiddleware<HonoEnv>(async (c, next) => {
  const user = c.get('user');
  if (user && user.plane !== 'platform')
    c.set('scope', scopeFor(user.workspaceId ?? DEMO_WORKSPACE_ID));
  await next();
});

export interface AuthOptions {
  testUser?: AuthUser;
  now?: () => number;
}

export const createAuth = (options: AuthOptions = {}) =>
  createMiddleware<HonoEnv>(async (c, next) => {
    if (PUBLIC_PATHS.has(c.req.path)) return next();
    if (c.req.method === 'POST' && /^\/api\/v1\/intake\/[^/]+$/.test(c.req.path)) return next();

    if (options.testUser) {
      c.set('user', { ...options.testUser });
      return next();
    }

    const now = (options.now ?? Date.now)();
    const bearer = /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '')?.[1];
    if (bearer?.startsWith('trk_') && !API_KEY_ROUTES.has(`${c.req.method} ${c.req.path}`)) {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }
    if (bearer && API_KEY_ROUTES.has(`${c.req.method} ${c.req.path}`)) {
      const principal = await authenticateApiKey(c.get('db'), bearer, now);
      if (!principal) throw new HttpError(401, 'unauthorized', 'Authentication required');
      await assertWorkspaceActive(c.get('db'), principal.workspaceId);
      c.set('apiKeyId', principal.keyId);
      c.set('user', {
        email: `api-key:${principal.keyId}`,
        role: 'viewer',
        workspaceId: principal.workspaceId,
      });
      return next();
    }

    const mode: 'dev' | 'access' = c.env.AUTH_MODE === 'dev' ? 'dev' : 'access';
    const cookie = c.env.SESSION_SECRET
      ? await readSession(
          c.env.SESSION_SECRET,
          cookieValue(c.req.header('cookie'), SESSION_COOKIE),
          now,
        )
      : null;
    let identity: string;

    if (cookie) {
      identity = cookie.email;
    } else if (mode === 'dev') {
      identity = (c.req.header('x-dev-user') ?? DEV_EMAIL).trim().toLowerCase();
    } else {
      try {
        const verified = await verifyAccessJwt(c.req.header('cf-access-jwt-assertion'), {
          teamDomain: c.env.ACCESS_TEAM_DOMAIN,
          audience: c.env.ACCESS_AUD,
          fetch: c.get('fetchFn'),
          now: () => now,
        });
        identity = verified.email;
      } catch (error) {
        if (error instanceof AccessAuthError) {
          console.error(
            JSON.stringify({
              level: 'warn',
              msg: 'access_token_rejected',
              request_id: c.get('requestId'),
              reason: error.reason,
            }),
          );
        }
        throw new HttpError(401, 'unauthorized', 'Authentication required');
      }
    }

    const operatorInput: OperatorInput = {
      db: c.get('db'),
      identity,
      mode,
      allowList: c.env.PLATFORM_OPERATORS,
      mfaHeader: c.req.header(PLATFORM_MFA_HEADER),
      accessEnforcesMfa: c.env.PLATFORM_MFA_ENFORCED_BY_ACCESS,
      now,
      verifiedSession: cookie
        ? { expiresAt: cookie.expiresAt, mfa: cookie.mfa || !mfaRequired(c.env) }
        : undefined,
    };
    const stillValid = async (user: AuthUser) => {
      if (!cookie) return;
      const current = user.credentialHash ? await credentialFingerprint(user.credentialHash) : null;
      if (current !== cookie.fingerprint) {
        throw new HttpError(401, 'session_ended', 'Your password changed. Sign in again.');
      }
      user.credentialHash = undefined;
    };
    if (isPlatformPath(c.req.path)) {
      const operator = await resolveOperator(operatorInput);
      await stillValid(operator);
      c.set('user', operator);
      return next();
    }
    if (
      c.req.path === SESSION_PATH ||
      c.req.path === PASSWORD_PATH ||
      c.req.path === RECOVERY_PATH ||
      MFA_ALLOWED_PATHS.has(c.req.path)
    ) {
      const operator = await resolveOperator(operatorInput).catch(() => null);
      if (operator) {
        await stillValid(operator);
        c.set('user', operator);
        return next();
      }
    }

    const staffUser = await resolveStaff(
      c.get('db'),
      identity,
      cookie ? 'access' : mode,
      c.env.ADMIN_EMAILS,
      now,
    );
    await stillValid(staffUser);
    if (cookie) {
      const needsMfa = mfaRequired(c.env) && staffUser.role === 'admin' && !cookie.mfa;
      staffUser.mfaVerified = !needsMfa;
      if (needsMfa && !MFA_ALLOWED_PATHS.has(c.req.path)) {
        throw new HttpError(401, 'mfa_required', 'Enter your authenticator code to continue.');
      }
    }
    if (
      cookie &&
      staffUser.mustChangePassword &&
      c.req.path !== SESSION_PATH &&
      c.req.path !== PASSWORD_PATH &&
      !MFA_ALLOWED_PATHS.has(c.req.path)
    ) {
      throw new HttpError(
        403,
        'password_change_required',
        'Change the one-time password before you continue.',
      );
    }
    c.set('user', staffUser);
    await next();
  });

export function requirePermission(permission: Permission) {
  return createMiddleware<HonoEnv>(async (c, next) => {
    if (!can(c.get('user')?.role, permission)) {
      throw new HttpError(403, 'forbidden', 'You do not have permission to do that');
    }
    await next();
  });
}

/**
 * Guards a route with one of the 29 workspace permissions the session reports. Until R03 moves
 * every handler onto them, the permission comes from the same role table the session uses.
 */
export function requireWorkspacePermission(permission: PermissionName) {
  return createMiddleware<HonoEnv>(async (c, next) => {
    const role = c.get('user')?.role;
    if (!role || !sessionPermissions(role).includes(permission)) {
      throw new HttpError(403, 'forbidden', 'You do not have permission to do that');
    }
    await next();
  });
}

export const requireApiKey = createMiddleware<HonoEnv>(async (c, next) => {
  if (!c.get('apiKeyId')) {
    throw new HttpError(401, 'unauthorized', 'Send an API key as a bearer token.');
  }
  await next();
});
