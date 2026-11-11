export function mfaRequired(env: { AUTH_MODE?: string; REQUIRE_MFA?: string }) {
  if (env.REQUIRE_MFA === 'true') return true;
  if (env.REQUIRE_MFA === 'false') return false;
  return env.AUTH_MODE !== 'dev';
}

export const MFA_ALLOWED_PATHS = new Set([
  '/api/v1/session',
  '/api/v1/auth/mfa/setup',
  '/api/v1/auth/mfa/verify',
]);
