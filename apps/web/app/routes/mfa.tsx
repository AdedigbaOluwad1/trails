import { useEffect, useState } from 'react';
import { redirect, useLoaderData, useNavigate } from 'react-router';
import { APP_NAME } from '@trails/shared';
import { getSession, setupMfa, verifyMfa } from '~/api/generated/session/session';
import { ApiError } from '~/api/errors';
import { keys } from '~/api/hooks';
import { BrandTile } from '~/components/brand-mark';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { CopyableId } from '~/components/ui/copyable-id';
import { Field, Input } from '~/components/ui/field';
import { paths } from '~/lib/paths';
import { queryClient } from '~/lib/query-client';
import { markAdminSession } from '~/lib/session';

export function meta() {
  return [{ title: `Second factor · ${APP_NAME}` }];
}

interface LoaderData {
  enrolled: boolean;
  home: string;
}

export async function clientLoader(): Promise<LoaderData | Response> {
  try {
    const session = await getSession();
    const home = session.plane === 'platform' ? paths.platform : paths.dashboard;
    if (session.mfa_verified) return redirect(home);
    return { enrolled: session.mfa_enrolled, home };
  } catch {
    markAdminSession(false);
    return redirect(paths.login);
  }
}

export default function Mfa() {
  const navigate = useNavigate();
  const { enrolled, home } = useLoaderData<LoaderData>();
  const [setup, setSetup] = useState<{ secret: string; otpauth_url: string } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (enrolled || setup) return;
    let cancelled = false;
    setupMfa()
      .then((result) => {
        if (!cancelled) setSetup(result);
      })
      .catch(() => {
        if (!cancelled) setError('We could not start the setup. Reload and try again.');
      });
    return () => {
      cancelled = true;
    };
  }, [enrolled, setup]);

  const submit = async () => {
    if (!/^\d{6}$/.test(code)) {
      setError('Enter the 6 digits from your authenticator app.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await verifyMfa({ code });
      queryClient.removeQueries({ queryKey: keys.session });
      navigate(home);
    } catch (caught) {
      setError(
        caught instanceof ApiError && caught.code !== 'internal_error'
          ? caught.message
          : 'Something went wrong on our side. Try again.',
      );
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-app flex-col justify-center bg-bg px-6 py-12 text-text sm:px-12">
      <div className="mx-auto flex w-full max-w-sm flex-col gap-8">
        <div className="flex items-center gap-3">
          <BrandTile size={32} />
          <span className="text-h2">{APP_NAME}</span>
        </div>
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-1">
            <h1 className="text-h1">
              {enrolled ? 'Enter your code' : 'Set up your second factor'}
            </h1>
            <p className="text-body text-text-2">
              {enrolled
                ? 'Open your authenticator app and enter the 6-digit code for trails.'
                : 'Admins sign in with a code from an authenticator app as well as a password.'}
            </p>
          </div>
          {error ? <Banner variant="danger">{error}</Banner> : null}
          {!enrolled && setup ? (
            <div className="flex flex-col gap-2 rounded-md border border-border bg-surface p-4">
              <p className="text-small text-text-2">
                In your authenticator app, add an account by entering this key, then type the code
                it shows.
              </p>
              <CopyableId id={setup.secret} plain className="text-body text-text break-all" />
            </div>
          ) : null}
          <form
            className="flex flex-col gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <Field label="6-digit code">
              {({ id, describedBy }) => (
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  value={code}
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  placeholder="123456"
                  className="tabular h-11"
                />
              )}
            </Field>
            <Button
              type="submit"
              variant="primary"
              loading={busy}
              loadingLabel="Checking…"
              disabled={!enrolled && !setup}
              className="h-11"
            >
              Continue
            </Button>
          </form>
        </div>
      </div>
    </main>
  );
}
