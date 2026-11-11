import { checkAccess, type PermissionName } from '@trails/shared';
import { createMiddleware } from 'hono/factory';
import { HttpError } from '../errors';
import type { HonoEnv } from '../types';

export const PLATFORM_PATH_PREFIX = '/api/v1/platform';

export function isPlatformPath(path: string) {
  return path === PLATFORM_PATH_PREFIX || path.startsWith(`${PLATFORM_PATH_PREFIX}/`);
}

export const platformGuard = createMiddleware<HonoEnv>(async (c, next) => {
  const user = c.get('user');
  if (!user) throw new HttpError(401, 'unauthorized', 'Authentication required');
  const denial = checkAccess(
    user.plane === 'platform' ? { plane: 'platform', role: 'platform_operator' } : null,
    'platform',
  );
  if (denial === 'unauthenticated' || denial === 'wrong_plane') {
    throw new HttpError(403, 'wrong_plane', 'This route is for platform operators only.');
  }
  if (!user.mfaVerified) {
    throw new HttpError(401, 'mfa_required', 'Platform sign-in needs a second factor.');
  }
  if (user.sessionExpiresAt !== undefined && user.sessionExpiresAt <= Date.now()) {
    throw new HttpError(401, 'session_expired', 'The platform session has expired.');
  }
  await next();
});

export const workspaceGuard = createMiddleware<HonoEnv>(async (c, next) => {
  if (
    isPlatformPath(c.req.path) ||
    c.req.path === '/api/v1/session' ||
    c.req.path === '/api/v1/auth/password' ||
    c.req.path.startsWith('/api/v1/auth/mfa/')
  )
    return next();
  if (c.get('user')?.plane === 'platform') {
    throw new HttpError(403, 'wrong_plane', 'Platform sessions cannot use workspace routes.');
  }
  await next();
});

export function requirePlatformPermission(permission: PermissionName) {
  return createMiddleware<HonoEnv>(async (c, next) => {
    const denial = checkAccess(
      { plane: 'platform', role: 'platform_operator' },
      'platform',
      permission,
    );
    if (denial || c.get('user')?.plane !== 'platform') {
      throw new HttpError(403, 'forbidden', 'You do not have permission to do that');
    }
    await next();
  });
}
