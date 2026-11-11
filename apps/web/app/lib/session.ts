const DEV_KEY = 'trails-dev-user';

export const ACCESS_LOGOUT_URL = '/cdn-cgi/access/logout';

export function getDevUser(): string | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null;
  return window.localStorage.getItem(DEV_KEY);
}

export function setDevUser(identity: string) {
  if (import.meta.env.DEV && typeof window !== 'undefined') {
    window.localStorage.setItem(DEV_KEY, identity.trim());
  }
}

const ADMIN_KEY = 'trails-admin-session';

export function hasAdminSession(): boolean {
  return typeof window !== 'undefined' && window.localStorage.getItem(ADMIN_KEY) === '1';
}

export function markAdminSession(on: boolean) {
  if (typeof window === 'undefined') return;
  if (on) window.localStorage.setItem(ADMIN_KEY, '1');
  else window.localStorage.removeItem(ADMIN_KEY);
}

export function clearDevUser() {
  if (typeof window !== 'undefined') window.localStorage.removeItem(DEV_KEY);
}
