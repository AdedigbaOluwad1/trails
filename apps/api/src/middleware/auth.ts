import { DEMO_WORKSPACE_ID, can, type Permission } from '@trails/shared';
import { createMiddleware } from 'hono/factory';
import { AccessAuthError, verifyAccessJwt } from '../auth/access';
import { DEV_EMAIL, resolveStaff } from '../auth/staff';
import { scopeFor } from '../db/scope';
import { HttpError } from '../errors';
import type { AuthUser, HonoEnv } from '../types';

const PUBLIC_PATHS = new Set(['/api/v1/health', '/api/v1/openapi.json']);

export const DEV_USER: AuthUser = { email: DEV_EMAIL, role: 'admin' };

export const attachScope = createMiddleware<HonoEnv>(async (c, next) => {
  const user = c.get('user');
  if (user) c.set('scope', scopeFor(user.workspaceId ?? DEMO_WORKSPACE_ID));
  await next();
});

export interface AuthOptions {
  testUser?: AuthUser;
  now?: () => number;
}

export const createAuth = (options: AuthOptions = {}) =>
  createMiddleware<HonoEnv>(async (c, next) => {
    if (PUBLIC_PATHS.has(c.req.path)) return next();

    if (options.testUser) {
      c.set('user', { ...options.testUser });
      return next();
    }

    const mode = c.env.AUTH_MODE;
    const now = (options.now ?? Date.now)();
    let identity: string;

    if (mode === 'dev') {
      identity = (c.req.header('x-dev-user') ?? DEV_EMAIL).trim().toLowerCase();
    } else if (mode === 'access') {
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
    } else {
      throw new HttpError(401, 'unauthorized', 'Authentication required');
    }

    c.set('user', await resolveStaff(c.get('db'), identity, mode, c.env.ADMIN_EMAILS, now));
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
