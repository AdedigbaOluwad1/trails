import { Link, useParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  getGetToolQueryKey,
  getListToolsQueryKey,
  useCheckTool,
  useGetTool,
} from '~/api/generated/tools/tools';
import { usePermissions } from '~/lib/use-permissions';
import { ApiError } from '~/api/errors';
import { HealthDot } from '~/components/tools/health-dot';
import { TryIt } from '~/components/tools/try-it';
import { Banner } from '~/components/ui/banner';
import { Button, buttonStyles } from '~/components/ui/button';
import { ErrorCard } from '~/components/ui/error-card';
import { PageHeader } from '~/components/ui/page-header';
import { RelativeTime } from '~/components/ui/relative-time';
import { SectionCard } from '~/components/ui/section-card';
import { SkeletonCard } from '~/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '~/components/ui/tabs';
import { cn } from '~/lib/cn';

export function meta() {
  return [{ title: 'Tool · trails' }];
}

export default function ToolDetail() {
  const { id = '' } = useParams();
  const tool = useGetTool(id);
  const client = useQueryClient();
  const check = useCheckTool();
  const { has } = usePermissions();

  if (tool.isError) {
    const notFound = tool.error instanceof ApiError && tool.error.status === 404;
    return (
      <ErrorCard
        title={notFound ? 'Tool not found' : 'This tool did not load'}
        message={notFound ? 'It may have been archived.' : tool.error.message}
        onRetry={notFound ? undefined : () => void tool.refetch()}
        retrying={tool.isFetching}
        action={
          <Link to="/dashboard/tools" className={buttonStyles({ variant: 'secondary' })}>
            Back to tools
          </Link>
        }
      />
    );
  }
  if (tool.isPending) return <SkeletonCard className="h-96" />;

  const { current, health, recent_checks: checks } = tool.data;
  const definition = current.definition;
  const hasCheckValues = definition.health !== undefined;

  const runCheck = () =>
    check.mutate(
      { id },
      {
        onSuccess: (result) => {
          void client.invalidateQueries({ queryKey: getGetToolQueryKey(id) });
          void client.invalidateQueries({ queryKey: getListToolsQueryKey() });
          if (!result.ok) toast.error(result.error ?? 'The check failed.');
          else if (result.drift) toast.warning('The check passed but the response has drifted.');
          else toast.success(`The check passed in ${result.latency_ms} ms.`);
        },
        onError: (caught) =>
          toast.error(caught instanceof ApiError ? caught.message : 'The check could not be run.'),
      },
    );

  return (
    <>
      <PageHeader
        back={{ to: '/dashboard/tools', label: 'Back to tools' }}
        title={tool.data.name}
        subtitle={definition.description}
        actions={
          <>
            {has('tools.manage') ? (
              <Button
                type="button"
                variant="secondary"
                loading={check.isPending}
                loadingLabel="Checking…"
                disabled={!hasCheckValues}
                title={
                  hasCheckValues
                    ? undefined
                    : 'Add check values by editing the tool to run a check.'
                }
                onClick={runCheck}
              >
                Run check
              </Button>
            ) : null}
            <Link
              to={`/dashboard/tools/${tool.data.id}/edit`}
              className={buttonStyles({ variant: 'secondary' })}
            >
              Edit
            </Link>
          </>
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-small text-text-2">
        <HealthDot health={health} />
        <span className="tabular">
          {health.latency_ms === null ? 'No latency yet' : `${health.latency_ms} ms`}
        </span>
        <span>Connection {definition.connection}</span>
        <span className="tabular">Version {current.version}</span>
      </div>
      {!hasCheckValues ? (
        <Banner variant="info" title="This tool is not checked on a schedule" className="mb-6">
          It has no check values. Edit the tool and fill them in to turn checks on.
        </Banner>
      ) : null}
      {health.drift ? (
        <Banner
          variant="warning"
          title="The live response no longer matches the sample"
          className="mb-6"
        >
          {health.drift_detail ?? 'A field changed shape.'}
        </Banner>
      ) : null}
      {health.state === 'red' ? (
        <Banner variant="danger" title="This tool is failing" className="mb-6">
          {health.consecutive_failures} checks in a row have failed. The agent will not rely on it.
        </Banner>
      ) : null}

      <Tabs defaultValue="definition">
        <TabsList label="Tool sections">
          <TabsTrigger value="definition">Definition</TabsTrigger>
          <TabsTrigger value="try">Try it</TabsTrigger>
          <TabsTrigger value="history">Probe history</TabsTrigger>
          <TabsTrigger value="versions">Versions</TabsTrigger>
        </TabsList>

        <TabsContent value="definition" className="mt-6 flex flex-col gap-6">
          <SectionCard title="Request">
            <p className="font-mono text-code">
              {definition.request.method} {definition.request.path}
            </p>
            <h4 className="mt-4 mb-2 text-caption text-text-3">Inputs</h4>
            {Object.keys(definition.inputs).length === 0 ? (
              <p className="text-small text-text-2">No inputs.</p>
            ) : (
              <ul className="flex flex-col gap-2 text-small">
                {Object.entries(definition.inputs).map(([name, input]) => (
                  <li key={name} className="flex flex-wrap gap-x-3">
                    <span className="font-mono">{name}</span>
                    <span className="text-text-3">{input.type}</span>
                    <span className="text-text-2">
                      {input.bind
                        ? 'from' in input.bind
                          ? `from ${input.bind.from}`
                          : `fixed ${String(input.bind.const)}`
                        : 'supplied by the model'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
          <SectionCard
            title="What the model may see"
            description="Only these fields reach the model."
          >
            <ul className="flex flex-col gap-2 text-small">
              {definition.response.fields.map((field) => (
                <li key={field.path} className="flex flex-wrap items-baseline gap-x-3">
                  <span className="font-mono">{field.path}</span>
                  {field.label ? <span className="text-text">{field.label}</span> : null}
                  <span className="text-text-2">{field.meaning}</span>
                  {field.mask && field.mask !== 'none' ? (
                    <span className="rounded-full bg-surface-3 px-2 text-caption text-text-2">
                      masked: {field.mask}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            <h4 className="mt-4 mb-2 text-caption text-text-3">Sample response</h4>
            <pre className="max-h-64 overflow-auto rounded-md border border-border bg-surface-2 p-3 font-mono text-code">
              {JSON.stringify(definition.response.example, null, 2)}
            </pre>
          </SectionCard>
        </TabsContent>

        <TabsContent value="try" className="mt-6">
          <TryIt toolId={tool.data.id} definition={definition} />
        </TabsContent>

        <TabsContent value="history" className="mt-6">
          <SectionCard
            title="Recent checks"
            description="Scheduled probes and live investigations."
          >
            {checks.length === 0 ? (
              <p className="text-small text-text-2">No checks have run yet.</p>
            ) : (
              <ol className="flex flex-col divide-y divide-border">
                {checks.map((check) => (
                  <li key={check.id} className="flex items-center gap-4 py-2 text-small">
                    <span
                      className={cn(
                        'size-2.5 rounded-full',
                        check.ok ? (check.drift ? 'bg-warning' : 'bg-success') : 'bg-danger',
                      )}
                      aria-hidden
                    />
                    <span className="w-16">
                      {check.ok ? (check.drift ? 'Drifted' : 'Passed') : 'Failed'}
                    </span>
                    <span className="tabular w-20 text-text-2">
                      {check.latency_ms === null ? '—' : `${check.latency_ms} ms`}
                    </span>
                    <span className="w-28 text-text-2">{check.source}</span>
                    <span className="min-w-0 flex-1 truncate text-text-2">{check.error ?? ''}</span>
                    <RelativeTime at={check.checked_at} className="text-text-3" />
                  </li>
                ))}
              </ol>
            )}
          </SectionCard>
        </TabsContent>

        <TabsContent value="versions" className="mt-6">
          <SectionCard
            title="Versions"
            description="Past versions are kept so old decisions can be replayed."
          >
            <ol className="flex flex-col divide-y divide-border">
              {[...tool.data.versions].reverse().map((version) => (
                <li key={version.id} className="flex items-center gap-4 py-2 text-small">
                  <span className="tabular w-10">v{version.version}</span>
                  <span className="flex-1 text-text-2">{version.created_by}</span>
                  <RelativeTime at={version.created_at} className="text-text-3" />
                </li>
              ))}
            </ol>
          </SectionCard>
        </TabsContent>
      </Tabs>
    </>
  );
}
