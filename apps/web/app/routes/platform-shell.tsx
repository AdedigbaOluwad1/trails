import { useEffect } from 'react';
import { Outlet, redirect, useLocation, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { adminLogout, getSession } from '~/api/generated/session/session';
import { ApiError } from '~/api/errors';
import { keys, useSession } from '~/api/hooks';
import { Sidebar } from '~/components/shell/sidebar';
import { UserMenu } from '~/components/shell/user-menu';
import { Button } from '~/components/ui/button';
import { AppIcon } from '~/components/app-icon';
import { ErrorCard } from '~/components/ui/error-card';
import { entryForPath, navFor } from '~/lib/nav';
import { paths } from '~/lib/paths';
import { queryClient } from '~/lib/query-client';
import { ACCESS_LOGOUT_URL, clearDevUser, hasAdminSession, markAdminSession } from '~/lib/session';
import { useTheme } from '~/lib/theme';

export function meta() {
  return [{ title: 'Platform · trails' }];
}

export async function clientLoader() {
  try {
    const session = await queryClient.fetchQuery({
      queryKey: keys.session,
      queryFn: () => getSession(),
      staleTime: 30_000,
    });
    if (!session.mfa_verified) return redirect(paths.mfa);
    if (session.must_change_password) return redirect(paths.changePassword);
    if (session.plane !== 'platform') return redirect(paths.dashboard);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      clearDevUser();
      markAdminSession(false);
      queryClient.clear();
      return redirect(`${paths.login}?notice=ended`);
    }
    throw error;
  }
  return null;
}

export default function PlatformShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const session = useSession();
  const { resolved, toggle } = useTheme();

  const granted = session.data?.permissions ?? [];
  const items = navFor('platform', granted).map((entry) => ({
    id: entry.id,
    label: entry.label,
    icon: entry.icon,
    to: entry.to,
  }));

  useEffect(() => {
    if (session.data && session.data.plane !== 'platform')
      navigate(paths.dashboard, { replace: true });
  }, [session.data, navigate]);

  const signOut = () => {
    const password = hasAdminSession();
    clearDevUser();
    markAdminSession(false);
    client.clear();
    if (password) {
      void adminLogout().finally(() => navigate(paths.login));
      return;
    }
    if (import.meta.env.DEV) {
      toast('You are signed out.');
      navigate(paths.login);
      return;
    }
    window.location.assign(ACCESS_LOGOUT_URL);
  };

  return (
    <div className="flex h-app bg-bg text-text">
      <a
        href="#main"
        className="sr-only rounded-md bg-surface px-4 py-2 text-small focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50"
      >
        Skip to content
      </a>
      <Sidebar
        items={items}
        activeId={entryForPath(location.pathname)?.id ?? ''}
        collapsed={false}
        onToggle={() => undefined}
        toggleDisabled
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border bg-surface px-4">
          <span className="inline-flex h-7 items-center gap-2 rounded-full bg-warning-soft px-3 text-caption text-warning">
            <AppIcon name="nav.platform" size={16} />
            Platform console
          </span>
          <p className="text-small text-text-2">Health and usage only. No tenant content.</p>
          <div className="ml-auto flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              onClick={toggle}
              aria-label={resolved === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              <AppIcon name={resolved === 'dark' ? 'common.sun' : 'common.moon'} size={20} />
            </Button>
            <UserMenu
              user={{
                email: session.data?.user.email ?? '',
                name: session.data?.user.name,
                role: session.data?.user.role ?? 'platform_operator',
                authMode: import.meta.env.DEV ? 'dev' : 'access',
              }}
              onSignOut={signOut}
              onChangePassword={() => navigate(paths.changePassword)}
              onRecoveryCodes={() => navigate(paths.recoveryCodes)}
            />
          </div>
        </header>
        <main id="main" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto focus:outline-none">
          <div className="mx-auto max-w-360 px-8 py-8 max-xl:px-6">
            {session.data ? <Outlet /> : null}
          </div>
        </main>
      </div>
    </div>
  );
}

export function ErrorBoundary() {
  return (
    <ErrorCard
      layout="centered"
      title="This page did not load"
      message="Reload the page, or go back and try again."
      onRetry={() => window.location.reload()}
      className="mt-8"
    />
  );
}
