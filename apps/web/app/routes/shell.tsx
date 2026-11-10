import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Outlet,
  isRouteErrorResponse,
  redirect,
  useLocation,
  useNavigate,
  useRouteError,
  useSearchParams,
} from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CommandPalette, type PaletteItem } from '~/components/command-palette';
import { DemoDrawer } from '~/components/demo-drawer';
import { Sidebar, type SidebarItem } from '~/components/shell/sidebar';
import type { ProviderTestResult } from '~/components/provider-pill';
import { Topbar } from '~/components/shell/topbar';
import { ErrorCard } from '~/components/ui/error-card';
import { paths } from '~/lib/paths';
import { useMediaQuery } from '~/lib/use-media-query';
import { useTheme } from '~/lib/theme';
import { TYPE_ICONS, TYPE_LABELS } from '~/lib/labels';
import { formatNaira } from '@trails/shared';
import { shortId } from '~/lib/format';
import { getSession } from '~/api/generated/session/session';
import { useListApprovals } from '~/api/generated/approvals/approvals';
import {
  keys,
  useDisputeSearch,
  useProfiles,
  useSession,
  useSetProfile,
  useTestProfile,
} from '~/api/hooks';
import { queryClient } from '~/lib/query-client';
import { ACCESS_LOGOUT_URL, clearDevUser, getDevUser } from '~/lib/session';
import { usePermissions } from '~/lib/use-permissions';
import { allowedAt, entryForPath, navFor } from '~/lib/nav';
import { Forbidden } from '~/components/forbidden';
import { ApiError } from '~/api/errors';

const SIDEBAR_KEY = 'trails-sidebar-collapsed';

export function noticeFor(error: ApiError) {
  if (error.code === 'suspended') return 'suspended';
  return error.code === 'no_access' ? 'no_access' : 'ended';
}

export async function clientLoader() {
  if (import.meta.env.DEV && !getDevUser()) return redirect(paths.login);
  try {
    const session = await queryClient.fetchQuery({
      queryKey: keys.session,
      queryFn: () => getSession(),
      staleTime: 30_000,
    });
    if (session.plane === 'platform') return redirect(paths.platform);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      clearDevUser();
      queryClient.clear();
      return redirect(`${paths.login}?notice=${noticeFor(error)}`);
    }
    throw error;
  }
  return null;
}

const DEV_ITEMS: SidebarItem[] = import.meta.env.DEV
  ? [
      { id: 'design', label: 'Design system', icon: 'common.sparkle', to: '/design' },
      { id: 'brand', label: 'Brand', icon: 'common.shield_check', to: '/brand' },
    ]
  : [];

function activeIdFor(pathname: string) {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] !== 'dashboard') return '';
  if (parts.length === 1) return 'overview';
  const section = parts[1] ?? '';
  return entryForPath(pathname)?.id ?? section;
}

export default function Shell() {
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { toggle } = useTheme();
  const session = useSession();
  const profiles = useProfiles();
  const testProfile = useTestProfile();
  const [providerTest, setProviderTest] = useState<ProviderTestResult | null>(null);
  const [preferCollapsed, setCollapsed] = useState(false);
  const narrow = useMediaQuery('(max-width: 1279px)');
  const collapsed = narrow || preferCollapsed;
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [searchParams, setSearchParams] = useSearchParams();
  const setProfile = useSetProfile();
  const found = useDisputeSearch(paletteOpen ? paletteQuery : '');

  useEffect(() => {
    setCollapsed(window.localStorage.getItem(SIDEBAR_KEY) === '1');
  }, []);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((value) => {
      window.localStorage.setItem(SIDEBAR_KEY, value ? '0' : '1');
      return !value;
    });
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const error = session.error;
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      clearDevUser();
      client.clear();
      navigate(`${paths.login}?notice=${noticeFor(error)}`, { replace: true });
    }
  }, [session.error, client, navigate]);

  const handleSignOut = useCallback(() => {
    clearDevUser();
    client.clear();
    if (import.meta.env.DEV) {
      toast('You are signed out.');
      navigate(paths.login);
      return;
    }
    window.location.assign(ACCESS_LOGOUT_URL);
  }, [client, navigate]);

  const permissions = usePermissions();
  const granted = useMemo(() => session.data?.permissions ?? [], [session.data]);
  const isAdmin = permissions.can('demo.use');
  const approvals = useListApprovals(
    { state: 'awaiting_approval', page_size: 1 },
    { query: { enabled: permissions.has('actions.decide'), refetchInterval: 15_000 } },
  );
  const waiting = approvals.data?.total ?? 0;

  const items = useMemo<SidebarItem[]>(
    () =>
      navFor('workspace', granted).map((entry) => ({
        id: entry.id,
        label: entry.label,
        icon: entry.icon,
        to: entry.to,
        count: entry.id === 'approvals' ? waiting : undefined,
      })),
    [granted, waiting],
  );

  const footerItems = useMemo<SidebarItem[]>(
    () => [
      ...(isAdmin
        ? [
            {
              id: 'demo',
              label: 'Demo',
              icon: 'nav.demo' as const,
              onSelect: () =>
                setSearchParams(
                  (current) => {
                    const next = new URLSearchParams(current);
                    next.set('demo', '1');
                    return next;
                  },
                  { replace: true },
                ),
            },
          ]
        : []),
      ...DEV_ITEMS,
    ],
    [isAdmin, setSearchParams],
  );

  const paletteItems = useMemo<PaletteItem[]>(
    () => [
      ...navFor('workspace', granted).map<PaletteItem>((entry) => ({
        id: `go-${entry.id}`,
        label: `Go to ${entry.label}`,
        icon: entry.icon,
        group: 'Navigation',
        onSelect: () => navigate(entry.to),
      })),
      {
        id: 'theme',
        label: 'Toggle theme',
        icon: 'common.moon',
        group: 'Actions',
        onSelect: toggle,
      },
      ...(isAdmin && profiles.data
        ? profiles.data
            .filter((profile) => !profile.active)
            .map<PaletteItem>((profile) => ({
              id: `profile-${profile.name}`,
              label: `Switch to ${profile.label.toLowerCase()} model`,
              icon: profile.kind === 'onprem' ? 'provider.onprem' : 'provider.hosted',
              group: 'Actions',
              hint: profile.kind === 'hosted' ? 'Asks to confirm' : undefined,
              onSelect: () => {
                if (profile.kind === 'hosted') navigate(paths.settings);
                else
                  setProfile.mutate(profile.name, {
                    onSuccess: () => toast.success('Switched to the on-premise model.'),
                  });
              },
            }))
        : []),
      {
        id: 'sign-out',
        label: 'Sign out',
        icon: 'common.logout',
        group: 'Actions',
        onSelect: handleSignOut,
      },
      ...(found.data?.items ?? []).map<PaletteItem>((item) => ({
        id: `case-${item.id}`,
        label: `${item.customer_name} · ${item.classified_type ? TYPE_LABELS[item.classified_type] : 'Investigating'} · ${formatNaira(item.amount_minor)} · ${item.reference} ${item.id}`,
        icon: item.classified_type ? TYPE_ICONS[item.classified_type] : 'nav.cases',
        group: 'Cases',
        hint: shortId(item.id),
        onSelect: () => navigate(paths.case(item.id)),
      })),
    ],
    [navigate, toggle, handleSignOut, isAdmin, granted, profiles.data, setProfile, found.data],
  );

  const active = profiles.data?.find((profile) => profile.active) ?? null;

  const runProviderTest = () => {
    if (!active) return;
    setProviderTest(null);
    testProfile.mutate(active.name, {
      onSuccess: (result) =>
        setProviderTest({ ok: result.ok, latency: result.latency_ms, error: result.error }),
      onError: (error) =>
        setProviderTest({
          ok: false,
          error:
            error instanceof ApiError
              ? error.message
              : 'Something went wrong on our side. Try again.',
        }),
    });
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
        footerItems={footerItems}
        activeId={activeIdFor(location.pathname)}
        collapsed={collapsed}
        onToggle={toggleCollapsed}
        toggleDisabled={narrow}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar
          provider={active ?? { name: 'loading', kind: 'onprem', model: 'loading' }}
          profiles={profiles.data}
          onTestProvider={
            permissions.has('model_profile.manage') && active ? runProviderTest : undefined
          }
          testingProvider={testProfile.isPending}
          providerTest={providerTest}
          user={{
            email: session.data?.user.email ?? '',
            name: session.data?.user.name,
            role: session.data?.user.role ?? 'support',
            authMode: import.meta.env.DEV ? 'dev' : 'access',
            signedInAt: undefined,
          }}
          onSignOut={handleSignOut}
          onSearch={() => setPaletteOpen(true)}
        />
        <main id="main" tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto focus:outline-none">
          <div
            key={location.pathname}
            className="mx-auto max-w-360 animate-rise px-8 py-8 max-xl:px-6"
          >
            {!permissions.ready ? null : allowedAt(location.pathname, 'workspace', granted) ? (
              <Outlet />
            ) : (
              <Forbidden granted={granted} />
            )}
          </div>
        </main>
      </div>
      <CommandPalette
        open={paletteOpen}
        onOpenChange={(open) => {
          setPaletteOpen(open);
          if (!open) setPaletteQuery('');
        }}
        items={paletteItems}
        query={paletteQuery}
        onQueryChange={setPaletteQuery}
      />
      {isAdmin ? (
        <DemoDrawer
          open={searchParams.get('demo') === '1'}
          onOpenChange={(open) => {
            if (open) return;
            setSearchParams(
              (current) => {
                const next = new URLSearchParams(current);
                next.delete('demo');
                return next;
              },
              { replace: true },
            );
          }}
        />
      ) : null}
    </div>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  return (
    <ErrorCard
      layout="centered"
      title={notFound ? 'Page not found' : 'This page did not load'}
      message={notFound ? "That page doesn't exist." : 'Reload the page, or go back and try again.'}
      code={isRouteErrorResponse(error) ? String(error.status) : undefined}
      onRetry={() => window.location.reload()}
      className="mt-8"
    />
  );
}
