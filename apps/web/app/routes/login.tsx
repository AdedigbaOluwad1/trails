import { useState } from 'react';
import { redirect, useLoaderData, useNavigate, useSearchParams } from 'react-router';
import { APP_NAME } from '@trails/shared';
import { adminLogin, getSession } from '~/api/generated/session/session';
import { getApiV1Me } from '~/api/generated/system/system';
import { ApiError } from '~/api/errors';
import { keys } from '~/api/hooks';
import { AppIcon } from '~/components/app-icon';
import { BrandMark } from '~/components/brand-mark';
import { TrailLogo } from '~/components/brand-logo';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Field, Input } from '~/components/ui/field';
import { paths } from '~/lib/paths';
import { queryClient } from '~/lib/query-client';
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
  no_access:
    "You signed in, but your email isn't set up for this app yet. Ask an admin to add you.",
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
      return redirect(current.plane === 'platform' ? paths.platform : destination);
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
  { icon: 'common.lock', text: 'Sensitive data is masked before the agent sees it.' },
  { icon: 'common.shield_check', text: 'Every agent step is recorded and tamper-evident.' },
  { icon: 'common.clock', text: 'Built around your own resolution deadlines.' },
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
  const [view, setView] = useState<'staff' | 'password'>('staff');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');

  const continueWithSso = async () => {
    setBusy(true);
    setError(null);
    try {
      const me = await getApiV1Me();
      queryClient.setQueryData(keys.me, me);
      navigate(paths.dashboard);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) {
        setError(
          "Single sign-on isn't set up for this site. Ask your administrator to finish setting it up, or sign in with a password.",
        );
      } else if (caught instanceof ApiError && caught.status === 403) {
        setError(NOTICES[caught.code === 'suspended' ? 'suspended' : 'no_access'] ?? null);
      } else {
        fail(caught);
      }
      setBusy(false);
    }
  };

  const toggleLabel: string =
    view === 'password' ? 'Back to staff sign in' : 'Have a password? Sign in with your email';

  const toggleView = () => {
    setError(null);
    setView(view === 'password' ? 'staff' : 'password');
  };

  const submitAdmin = async () => {
    if (!adminEmail.trim() || !adminPassword) {
      setError('Enter your email and password.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      clearDevUser();
      const result = await adminLogin({ email: adminEmail.trim(), password: adminPassword });
      markAdminSession(true);
      queryClient.clear();
      if (result.mfa !== 'none') {
        navigate(paths.mfa);
        return;
      }
      const current = await getSession();
      navigate(current.plane === 'platform' ? paths.platform : paths.dashboard);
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
          <TrailLogo className="h-8" />
        </div>
        <div className="relative z-10 flex max-w-md flex-col gap-8">
          <div className="flex flex-col gap-3">
            <h2 className="text-display">Investigate any transaction with the evidence in view.</h2>
            <p className="text-body text-text-2">
              An investigator for any chain of transactions that shows its work, so every decision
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
          className="pointer-events-none absolute -right-32 -bottom-40 text-accent-soft"
        />
        <p className="relative z-10 text-caption text-text-3">
          For authorised staff only. Activity is logged.
        </p>
      </aside>

      <main className="flex flex-col justify-center px-6 py-12 sm:px-12">
        <div className="mx-auto flex w-full max-w-sm flex-col gap-8">
          <div className="flex items-center gap-3 lg:hidden">
            <TrailLogo className="h-8" />
          </div>

          <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-1">
              <h1 className="text-h1">
                {view === 'password' ? 'Sign in with a password' : 'Sign in'}
              </h1>
              <p className="text-body text-text-2">
                {view === 'password'
                  ? 'Use your work email and the password you were given.'
                  : import.meta.env.DEV
                    ? 'Use your staff ID to sign in.'
                    : 'You sign in through your organisation single sign-on. We then check your access here.'}
              </p>
            </div>

            {notice && !error ? <Banner variant="warning">{notice}</Banner> : null}
            {error ? <Banner variant="danger">{error}</Banner> : null}

            {view === 'password' ? (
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
                <div className="flex flex-col gap-3">
                  <Button
                    type="submit"
                    variant="primary"
                    loading={busy}
                    loadingLabel="Signing in…"
                    className="h-11"
                  >
                    Sign in
                  </Button>
                  <Button type="button" variant="secondary" className="h-11" onClick={toggleView}>
                    {toggleLabel}
                  </Button>
                </div>
              </form>
            ) : import.meta.env.DEV ? (
              <form
                className="flex flex-col gap-5"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submitStaff();
                }}
              >
                <Field label="Staff ID" hint="The ID your administrator gave you.">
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
                <div className="flex flex-col gap-3">
                  <Button
                    type="submit"
                    variant="primary"
                    loading={busy}
                    loadingLabel="Checking…"
                    className="h-11"
                  >
                    Continue
                  </Button>
                  <Button type="button" variant="secondary" className="h-11" onClick={toggleView}>
                    {toggleLabel}
                  </Button>
                </div>
              </form>
            ) : (
              <div className="flex flex-col gap-3">
                <Button
                  variant="primary"
                  className="h-11"
                  loading={busy}
                  loadingLabel="Checking…"
                  onClick={() => void continueWithSso()}
                >
                  <AppIcon name="common.shield_check" size={20} />
                  Continue
                </Button>
                <Button type="button" variant="secondary" className="h-11" onClick={toggleView}>
                  {toggleLabel}
                </Button>
              </div>
            )}
          </div>

          <p className="text-caption text-text-3">
            Need access? Ask your administrator. Activity is logged.
          </p>
        </div>
      </main>
    </div>
  );
}
