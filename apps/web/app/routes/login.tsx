import { useState } from 'react';
import { redirect, useLoaderData, useNavigate, useSearchParams } from 'react-router';
import { APP_NAME } from '@trails/shared';
import { adminLogin, getSession } from '~/api/generated/session/session';
import { getApiV1Me } from '~/api/generated/system/system';
import { ApiError } from '~/api/errors';
import { keys } from '~/api/hooks';
import { AppIcon } from '~/components/app-icon';
import { BrandMark, BrandTile } from '~/components/brand-mark';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Field, Input } from '~/components/ui/field';
import { paths } from '~/lib/paths';
import { queryClient } from '~/lib/query-client';
import { MOCK_IDENTITIES } from '~/mocks/roles';
import { ROLE_LABELS } from '~/lib/labels';
import {
  clearDevUser,
  getDevUser,
  hasAdminSession,
  markAdminSession,
  setDevUser,
} from '~/lib/session';

export function meta() {
  return [{ title: `Sign in · ${APP_NAME}` }];
}

const NOTICES: Record<string, string> = {
  ended: 'Your session ended, or your access changed. Sign in again, or ask an admin.',
  suspended: 'This account is suspended. Ask an admin to restore it.',
  no_access: "Your account isn't set up for this app. Ask an admin to add you.",
};

interface LoaderData {
  problem: string | null;
}

export async function clientLoader({
  request,
}: {
  request: Request;
}): Promise<LoaderData | Response> {
  const search = new URL(request.url).searchParams;
  const notice = search.get('notice');
  const to = search.get('to');
  const destination = to?.startsWith(paths.dashboard) ? to : paths.dashboard;

  if (hasAdminSession() && !notice) {
    try {
      const current = await getSession();
      if (current.plane === 'platform') return redirect(paths.platform);
    } catch {
      markAdminSession(false);
    }
  }

  if (import.meta.env.DEV) {
    const as = search.get('as');
    if (as) {
      setDevUser(as);
      queryClient.clear();
      return redirect(destination);
    }
    if (getDevUser() && !notice) return redirect(destination);
    return { problem: null };
  }

  try {
    await queryClient.fetchQuery({
      queryKey: keys.me,
      queryFn: () => getApiV1Me(),
      staleTime: 30_000,
    });
    if (!notice) return redirect(destination);
    return { problem: null };
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) {
      return { problem: error.code === 'suspended' ? 'suspended' : 'no_access' };
    }
    return { problem: null };
  }
}

const TRUST_POINTS = [
  { icon: 'provider.onprem', text: 'Customer data stays inside your infrastructure.' },
  { icon: 'common.shield_check', text: 'Every agent step is recorded and tamper-evident.' },
  { icon: 'common.clock', text: 'Built around the 72-hour resolution window.' },
] as const;

export default function Login() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { problem } = useLoaderData<LoaderData>();
  const noticeKey = searchParams.get('notice') ?? problem;
  const notice = noticeKey ? (NOTICES[noticeKey] ?? NOTICES.ended) : null;
  const [staffId, setStaffId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<'staff' | 'admin'>('staff');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');

  const submitAdmin = async () => {
    if (!adminEmail.trim() || !adminPassword) {
      setError('Enter your email and password.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      clearDevUser();
      await adminLogin({ email: adminEmail.trim(), password: adminPassword });
      markAdminSession(true);
      queryClient.clear();
      navigate(paths.platform);
    } catch (caught) {
      setError(
        caught instanceof ApiError && caught.code !== 'internal_error'
          ? caught.message
          : 'Something went wrong on our side. Try again.',
      );
      setBusy(false);
    }
  };

  const fail = (caught: unknown) => {
    if (caught instanceof ApiError && caught.code === 'no_access') {
      setError(
        "We couldn't find that staff ID. If you should have access, ask an admin to add you.",
      );
      return;
    }
    setError(
      caught instanceof ApiError ? caught.message : 'Something went wrong on our side. Try again.',
    );
  };

  const submitStaff = async () => {
    if (!/^\d{4,8}$/.test(staffId.trim())) {
      setError('Enter your staff ID. It is 4 to 8 digits.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setDevUser(staffId);
      queryClient.clear();
      const me = await getApiV1Me();
      queryClient.setQueryData(keys.me, me);
      navigate(paths.dashboard);
    } catch (caught) {
      clearDevUser();
      fail(caught);
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-app grid-cols-1 bg-bg text-text lg:grid-cols-[minmax(0,1fr)_minmax(0,34rem)]">
      <aside className="relative hidden overflow-hidden border-r border-border bg-surface lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div className="flex items-center gap-3">
          <BrandTile size={36} />
          <span className="text-h2">{APP_NAME}</span>
        </div>
        <div className="relative z-10 flex max-w-md flex-col gap-8">
          <div className="flex flex-col gap-3">
            <h2 className="text-display">Settle disputes with the evidence in view.</h2>
            <p className="text-body text-text-2">
              An investigator for card and transfer disputes that shows its work, so every decision
              can be checked.
            </p>
          </div>
          <ul className="flex flex-col gap-4">
            {TRUST_POINTS.map((point) => (
              <li key={point.text} className="flex items-center gap-3 text-small text-text-2">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-text">
                  <AppIcon name={point.icon} size={16} />
                </span>
                {point.text}
              </li>
            ))}
          </ul>
        </div>
        <BrandMark
          size={520}
          className="pointer-events-none absolute -right-32 -bottom-40 text-surface-2"
        />
        <p className="relative z-10 text-caption text-text-3">
          For authorised bank staff only. Activity is logged.
        </p>
      </aside>

      <main className="flex flex-col justify-center px-6 py-12 sm:px-12">
        <div className="mx-auto flex w-full max-w-sm flex-col gap-8">
          <div className="flex items-center gap-3 lg:hidden">
            <BrandTile size={32} />
            <span className="text-h2">{APP_NAME}</span>
          </div>

          <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-1">
              <h1 className="text-h1">{view === 'admin' ? 'Admin sign in' : 'Sign in'}</h1>
              <p className="text-body text-text-2">
                {view === 'admin'
                  ? 'For platform administrators. Use the email and password set for this deployment.'
                  : import.meta.env.DEV
                    ? 'Use your staff ID to sign in.'
                    : 'You sign in through your bank single sign-on. We then check your access here.'}
              </p>
            </div>

            {notice && !error ? <Banner variant="warning">{notice}</Banner> : null}
            {error ? <Banner variant="danger">{error}</Banner> : null}

            {view === 'admin' ? (
              <form
                className="flex flex-col gap-5"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submitAdmin();
                }}
              >
                <Field label="Email">
                  {({ id, describedBy }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      type="email"
                      value={adminEmail}
                      onChange={(event) => setAdminEmail(event.target.value)}
                      autoComplete="username"
                      autoFocus
                      className="h-11"
                    />
                  )}
                </Field>
                <Field label="Password">
                  {({ id, describedBy }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      type="password"
                      value={adminPassword}
                      onChange={(event) => setAdminPassword(event.target.value)}
                      autoComplete="current-password"
                      className="h-11"
                    />
                  )}
                </Field>
                <Button
                  type="submit"
                  variant="primary"
                  loading={busy}
                  loadingLabel="Signing in…"
                  className="h-11"
                >
                  Sign in
                </Button>
              </form>
            ) : import.meta.env.VITE_MOCK === '1' ? (
              <ul className="flex flex-col gap-2" aria-label="Mock sessions">
                {MOCK_IDENTITIES.map((entry) => (
                  <li key={entry.identity}>
                    <a
                      href={`/?as=${encodeURIComponent(entry.identity)}`}
                      className="flex h-12 items-center justify-between rounded-md border border-border bg-surface px-4 text-small hover:border-border-strong"
                    >
                      <span className="font-medium">{entry.name}</span>
                      <span className="text-text-2">{ROLE_LABELS[entry.role]}</span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : import.meta.env.DEV ? (
              <form
                className="flex flex-col gap-5"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submitStaff();
                }}
              >
                <Field label="Staff ID" hint="Printed on your staff card.">
                  {({ id, describedBy }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      value={staffId}
                      onChange={(event) =>
                        setStaffId(event.target.value.replace(/\D/g, '').slice(0, 8))
                      }
                      inputMode="numeric"
                      autoComplete="username"
                      autoFocus
                      placeholder="e.g. 100482"
                      className="tabular h-11"
                    />
                  )}
                </Field>
                <Button
                  type="submit"
                  variant="primary"
                  loading={busy}
                  loadingLabel="Checking…"
                  className="h-11"
                >
                  Continue
                </Button>
              </form>
            ) : (
              <Button variant="primary" className="h-11" onClick={() => navigate(paths.dashboard)}>
                <AppIcon name="common.shield_check" size={20} />
                Continue
              </Button>
            )}
          </div>

          <Button
            variant="ghost"
            className="self-start"
            onClick={() => {
              setError(null);
              setView(view === 'admin' ? 'staff' : 'admin');
            }}
          >
            {view === 'admin' ? 'Back to staff sign in' : 'Platform admin? Sign in with a password'}
          </Button>

          {view === 'staff' && import.meta.env.DEV && import.meta.env.VITE_MOCK !== '1' ? (
            <div className="rounded-lg border border-dashed border-border-strong p-4 text-small text-text-2">
              <p className="mb-1 text-caption text-text-3">Local development only</p>
              <p>
                Staff IDs in the seeded team: <span className="font-mono text-text">100001</span>{' '}
                dev admin, <span className="font-mono text-text">100482</span> admin,{' '}
                <span className="font-mono text-text">100731</span> analyst,{' '}
                <span className="font-mono text-text">100905</span> viewer,{' '}
                <span className="font-mono text-text">100346</span> invited (activates on first
                sign-in), <span className="font-mono text-text">100288</span> suspended. Run{' '}
                <span className="font-mono text-text">pnpm db:reset:local</span> if they are
                missing.
              </p>
            </div>
          ) : null}

          <p className="text-caption text-text-3">
            Need access? Ask your administrator. Activity is logged.
          </p>
        </div>
      </main>
    </div>
  );
}
