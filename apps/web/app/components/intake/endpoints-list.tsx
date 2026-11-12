import { useState } from 'react';
import { toast } from 'sonner';
import { useListIntakeEndpoints } from '~/api/generated/intake/intake';
import { ApiError } from '~/api/errors';
import { AppIcon } from '~/components/app-icon';
import { EndpointDialog } from '~/components/intake/endpoint-dialog';
import { SecretOnce } from '~/components/settings/secret-once';
import { Button } from '~/components/ui/button';
import { EmptyState } from '~/components/ui/empty-state';
import { ErrorCard } from '~/components/ui/error-card';
import { RelativeTime } from '~/components/ui/relative-time';
import { SectionCard } from '~/components/ui/section-card';
import { SkeletonCard } from '~/components/ui/skeleton';

const absolute = (path: string) => `${window.location.origin}${path}`;

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('URL copied.');
  } catch {
    toast.error('Copy failed. Select the URL and copy it by hand.');
  }
}

export function EndpointsList() {
  const list = useListIntakeEndpoints();
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const items = list.data?.items ?? [];

  const add = (
    <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
      <AppIcon name="common.plus" size={16} />
      New endpoint
    </Button>
  );

  return (
    <SectionCard
      title="Webhook endpoints"
      description="A provider posts its own payload to an endpoint. trails checks the signature, maps the fields and opens a case."
      action={items.length > 0 ? add : undefined}
    >
      {list.isLoading ? (
        <SkeletonCard />
      ) : list.isError ? (
        <ErrorCard
          message={
            list.error instanceof ApiError ? list.error.message : 'Endpoints could not be loaded.'
          }
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      ) : items.length === 0 ? (
        <EmptyState
          icon="nav.intake"
          title="No endpoints yet"
          description="Create one to let a payment provider or another system open cases without an API key."
          action={add}
        />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {items.map((endpoint) => (
            <li key={endpoint.id} className="flex flex-col gap-2 py-4 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-body font-medium">{endpoint.name}</h3>
                <span className="text-small text-text-3">
                  Created <RelativeTime at={endpoint.created_at} />
                </span>
              </div>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-md border border-border bg-surface-2 px-3 py-1.5 font-mono text-code">
                  {absolute(endpoint.url)}
                </code>
                <Button
                  variant="secondary"
                  size="icon-sm"
                  aria-label={`Copy the URL of ${endpoint.name}`}
                  onClick={() => void copy(absolute(endpoint.url))}
                >
                  <AppIcon name="common.copy" size={16} />
                </Button>
              </div>
              <p className="text-small text-text-2">
                Opens <span className="font-mono">{endpoint.case_type}</span> cases from{' '}
                {endpoint.mapping.length} mapped{' '}
                {endpoint.mapping.length === 1 ? 'field' : 'fields'}
                {endpoint.idempotency_path ? (
                  <>
                    , de-duplicated on{' '}
                    <span className="font-mono">{endpoint.idempotency_path}</span>
                  </>
                ) : null}
                {endpoint.event_filter ? (
                  <>
                    , only when <span className="font-mono">{endpoint.event_filter.path}</span> is{' '}
                    <span className="font-mono">{endpoint.event_filter.equals}</span>
                  </>
                ) : null}
                {endpoint.routes.length > 0 ? (
                  <>
                    , routed to{' '}
                    {endpoint.routes.map((route, index) => (
                      <span key={index}>
                        {index > 0 ? ', ' : ''}
                        <span className="font-mono">{route.case_type}</span> when{' '}
                        <span className="font-mono">{route.path}</span> is{' '}
                        <span className="font-mono">{route.equals}</span>
                      </span>
                    ))}
                  </>
                ) : null}
                .
              </p>
            </li>
          ))}
        </ul>
      )}

      <EndpointDialog open={open} onClose={() => setOpen(false)} onCreated={setSecret} />
      <SecretOnce
        title="Your endpoint signing secret"
        secret={secret}
        onClose={() => setSecret(null)}
      />
    </SectionCard>
  );
}
