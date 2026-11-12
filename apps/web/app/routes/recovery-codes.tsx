import { useState } from 'react';
import { redirect, useLoaderData, useNavigate } from 'react-router';
import { APP_NAME } from '@trails/shared';
import { getSession, regenerateRecoveryCodes } from '~/api/generated/session/session';
import { ApiError } from '~/api/errors';
import { BrandTile } from '~/components/brand-mark';
import { RecoveryCodes } from '~/components/mfa/recovery-codes';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { paths } from '~/lib/paths';
import { markAdminSession } from '~/lib/session';

export function meta() {
  return [{ title: `Recovery codes · ${APP_NAME}` }];
}

interface LoaderData {
  enrolled: boolean;
  home: string;
}

export async function clientLoader(): Promise<LoaderData | Response> {
  try {
    const session = await getSession();
    const home = session.plane === 'platform' ? paths.platform : paths.dashboard;
    if (!session.mfa_verified) return redirect(paths.mfa);
    return { enrolled: session.mfa_enrolled, home };
  } catch {
    markAdminSession(false);
    return redirect(paths.login);
  }
}

export default function RecoveryCodesPage() {
  const navigate = useNavigate();
  const { enrolled, home } = useLoaderData<LoaderData>();
  const [codes, setCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const make = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await regenerateRecoveryCodes();
      setCodes(result.recovery_codes);
    } catch (caught) {
      setError(
        caught instanceof ApiError && caught.code !== 'internal_error'
          ? caught.message
          : 'Something went wrong on our side. Try again.',
      );
    } finally {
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
            <h1 className="text-h1">Recovery codes</h1>
            <p className="text-body text-text-2">
              Use a recovery code to sign in if you lose your authenticator app. Each works once.
            </p>
          </div>
          {error ? <Banner variant="danger">{error}</Banner> : null}
          {codes ? (
            <RecoveryCodes codes={codes} doneLabel="Done" onDone={() => navigate(home)} />
          ) : enrolled ? (
            <div className="flex flex-col gap-4">
              <Banner variant="warning">
                Making new codes stops every code you have now from working.
              </Banner>
              <Button
                variant="primary"
                loading={busy}
                loadingLabel="Making codes…"
                onClick={() => void make()}
                className="h-11"
              >
                Make new recovery codes
              </Button>
              <Button variant="ghost" onClick={() => navigate(home)}>
                Back
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <Banner variant="info">
                You have no second factor yet. Recovery codes are made when you set one up.
              </Banner>
              <Button variant="ghost" onClick={() => navigate(home)}>
                Back
              </Button>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
