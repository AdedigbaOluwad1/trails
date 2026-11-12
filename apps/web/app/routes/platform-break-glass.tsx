import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { readBreakGlassCase } from '~/api/generated/platform/platform';
import { ApiError } from '~/api/errors';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { ErrorCard } from '~/components/ui/error-card';
import { Field, Input } from '~/components/ui/field';
import { PageHeader } from '~/components/ui/page-header';
import { RelativeTime } from '~/components/ui/relative-time';
import { SectionCard } from '~/components/ui/section-card';
import { StatusPill } from '~/components/ui/status-pill';
import type { CaseState } from '~/api/generated/model';

export function meta() {
  return [{ title: 'Break-glass · trails' }];
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;

function describe(error: unknown) {
  if (error instanceof ApiError && error.code === 'grant_not_active') {
    return 'That grant has ended or was revoked. Ask the workspace admin for a new one.';
  }
  if (error instanceof ApiError && error.status === 404) {
    return 'No active grant for you covers that case. Check both ids with the workspace admin.';
  }
  return error instanceof ApiError ? error.message : 'The case could not be read.';
}

export default function PlatformBreakGlass() {
  const [grantId, setGrantId] = useState('');
  const [caseId, setCaseId] = useState('');
  const [request, setRequest] = useState<{ grantId: string; caseId: string } | null>(null);

  const read = useQuery({
    queryKey: ['platform', 'break-glass', request],
    queryFn: () => readBreakGlassCase(request!.grantId, request!.caseId),
    enabled: request !== null,
    retry: false,
    staleTime: Infinity,
  });

  const valid = ID.test(grantId.trim()) && ID.test(caseId.trim());

  return (
    <>
      <PageHeader
        title="Break-glass"
        subtitle="Read one case a workspace admin has granted you. Every read is logged to that workspace's ledger."
      />
      <SectionCard
        title="Read a granted case"
        description="The admin gives you a grant id and the case ids it covers. Sensitive and free-text fields stay masked."
      >
        <form
          className="grid grid-cols-[1fr_1fr_auto] items-end gap-4 max-md:grid-cols-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) setRequest({ grantId: grantId.trim(), caseId: caseId.trim() });
          }}
        >
          <Field label="Grant id">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                className="font-mono"
                placeholder="bgg_01J9Z"
                value={grantId}
                onChange={(e) => setGrantId(e.target.value)}
              />
            )}
          </Field>
          <Field label="Case id">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                className="font-mono"
                placeholder="cas_01J9Z"
                value={caseId}
                onChange={(e) => setCaseId(e.target.value)}
              />
            )}
          </Field>
          <Button
            type="submit"
            variant="primary"
            disabled={!valid}
            loading={read.isFetching}
            loadingLabel="Reading…"
          >
            Read case
          </Button>
        </form>
        <div className="mt-6" aria-live="polite">
          {request === null ? null : read.isError ? (
            <ErrorCard
              message={describe(read.error)}
              onRetry={() => void read.refetch()}
              retrying={read.isFetching}
            />
          ) : read.data ? (
            <div className="flex flex-col gap-4">
              <Banner variant="info">
                This read was logged <RelativeTime at={read.data.read_logged_at} /> to the
                workspace's ledger under grant{' '}
                <span className="font-mono">{read.data.grant_id}</span>.
              </Banner>
              <dl className="grid grid-cols-[10rem_1fr] gap-x-4 gap-y-2 text-small">
                <dt className="text-text-3">Case</dt>
                <dd className="font-mono">{read.data.case_id}</dd>
                <dt className="text-text-3">State</dt>
                <dd>
                  <StatusPill status={read.data.state as CaseState} />
                </dd>
              </dl>
              <table className="w-full text-left text-small">
                <caption className="sr-only">Intake fields of the case</caption>
                <thead className="text-caption text-text-3">
                  <tr>
                    <th scope="col" className="py-2 font-medium">
                      Field
                    </th>
                    <th scope="col" className="py-2 font-medium">
                      Value
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(read.data.intake).map(([key, value]) => (
                    <tr key={key} className="border-t border-border">
                      <td className="py-2 font-mono">{key}</td>
                      <td className="py-2 font-mono">
                        {typeof value === 'object' ? JSON.stringify(value) : String(value)}
                        {read.data.masked_fields.includes(key) ? (
                          <span className="ml-2 text-text-3">(masked)</span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      </SectionCard>
    </>
  );
}
