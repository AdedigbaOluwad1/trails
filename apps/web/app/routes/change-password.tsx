import { useState } from 'react';
import { redirect, useLoaderData, useNavigate } from 'react-router';
import { APP_NAME } from '@trails/shared';
import { changePassword, getSession } from '~/api/generated/session/session';
import { ApiError } from '~/api/errors';
import { keys } from '~/api/hooks';
import { BrandTile } from '~/components/brand-mark';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Field, Input } from '~/components/ui/field';
import { paths } from '~/lib/paths';
import { queryClient } from '~/lib/query-client';
import { markAdminSession } from '~/lib/session';

export function meta() {
  return [{ title: `Change password · ${APP_NAME}` }];
}

interface LoaderData {
  forced: boolean;
  home: string;
}

export async function clientLoader(): Promise<LoaderData | Response> {
  try {
    const session = await getSession();
    return {
      forced: session.must_change_password,
      home: session.plane === 'platform' ? paths.platform : paths.dashboard,
    };
  } catch {
    markAdminSession(false);
    return redirect(paths.login);
  }
}

export const MIN_PASSWORD_LENGTH = 10;

export default function ChangePassword() {
  const navigate = useNavigate();
  const { forced, home } = useLoaderData<LoaderData>();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (next.length < MIN_PASSWORD_LENGTH) {
      setError(`Use at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (next !== confirm) {
      setError('The two new passwords do not match.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await changePassword({ current_password: current, new_password: next });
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
            <h1 className="text-h1">{forced ? 'Choose your own password' : 'Change password'}</h1>
            <p className="text-body text-text-2">
              {forced
                ? 'You signed in with a one-time password. Pick one only you know before you continue.'
                : 'Enter your current password, then a new one.'}
            </p>
          </div>
          {error ? <Banner variant="danger">{error}</Banner> : null}
          <form
            className="flex flex-col gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <Field label={forced ? 'One-time password' : 'Current password'}>
              {({ id, describedBy }) => (
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  type="password"
                  value={current}
                  onChange={(event) => setCurrent(event.target.value)}
                  autoComplete="current-password"
                  autoFocus
                  className="h-11"
                />
              )}
            </Field>
            <Field label="New password" hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}>
              {({ id, describedBy }) => (
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  type="password"
                  value={next}
                  onChange={(event) => setNext(event.target.value)}
                  autoComplete="new-password"
                  className="h-11"
                />
              )}
            </Field>
            <Field label="Repeat the new password">
              {({ id, describedBy }) => (
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  type="password"
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  autoComplete="new-password"
                  className="h-11"
                />
              )}
            </Field>
            <div className="flex flex-col gap-2">
              <Button
                type="submit"
                variant="primary"
                loading={busy}
                loadingLabel="Saving…"
                className="h-11"
              >
                Save password
              </Button>
              {forced ? null : (
                <Button
                  type="button"
                  variant="ghost"
                  className="h-11"
                  onClick={() => navigate(home)}
                >
                  Cancel
                </Button>
              )}
            </div>
          </form>
        </div>
      </div>
    </main>
  );
}
