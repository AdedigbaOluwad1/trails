import { Link } from 'react-router';
import { useListTools } from '~/api/generated/tools/tools';
import { ApiError } from '~/api/errors';
import { HealthDot } from '~/components/tools/health-dot';
import { buttonStyles } from '~/components/ui/button';
import { EmptyState } from '~/components/ui/empty-state';
import { ErrorCard } from '~/components/ui/error-card';
import { PageHeader } from '~/components/ui/page-header';
import { RelativeTime } from '~/components/ui/relative-time';
import { SkeletonTableRows } from '~/components/ui/skeleton';
import { AppIcon } from '~/components/app-icon';

export function meta() {
  return [{ title: 'Tools · trails' }];
}

export default function Tools() {
  const tools = useListTools({ query: { refetchInterval: 30_000 } });

  return (
    <>
      <PageHeader
        title="Tools"
        subtitle="The read-only calls the agent can make. A tool is checked on a schedule only once it has check values."
        actions={
          <Link to="/dashboard/tools/new" className={buttonStyles({ variant: 'primary' })}>
            <AppIcon name="common.plus" size={16} />
            New tool
          </Link>
        }
      />
      {tools.isError ? (
        <ErrorCard
          message={
            tools.error instanceof ApiError ? tools.error.message : 'Tools could not be loaded.'
          }
          requestId={tools.error instanceof ApiError ? tools.error.requestId : undefined}
          onRetry={() => void tools.refetch()}
          retrying={tools.isFetching}
        />
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-surface shadow-card">
          <table className="w-full text-left text-small">
            <caption className="sr-only">Tools and their health</caption>
            <thead className="border-b border-border bg-surface-2 text-caption text-text-3">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Tool
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Connection
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Health
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Latency
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Last checked
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Version
                </th>
              </tr>
            </thead>
            <tbody>
              {tools.isPending ? (
                <tr>
                  <td colSpan={6} className="p-0">
                    <SkeletonTableRows rows={4} columns={6} />
                  </td>
                </tr>
              ) : tools.data.items.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <EmptyState
                      icon="nav.tools"
                      title="No tools yet"
                      description="Add the first call the agent may make, such as looking up a transaction."
                      action={
                        <Link
                          to="/dashboard/tools/new"
                          className={buttonStyles({ variant: 'primary' })}
                        >
                          New tool
                        </Link>
                      }
                    />
                  </td>
                </tr>
              ) : (
                tools.data.items.map((tool) => (
                  <tr
                    key={tool.id}
                    className="border-b border-border last:border-0 hover:bg-surface-2"
                  >
                    <td className="px-4 py-3">
                      <Link
                        to={`/dashboard/tools/${tool.id}`}
                        className="font-medium text-text hover:underline focus-visible:underline"
                      >
                        {tool.name}
                      </Link>
                      <p className="max-w-md truncate text-text-3">{tool.description}</p>
                    </td>
                    <td className="px-4 py-3 text-text-2">{tool.connection}</td>
                    <td className="px-4 py-3">
                      <HealthDot health={tool.health} />
                    </td>
                    <td className="tabular px-4 py-3 text-right">
                      {tool.health.latency_ms === null ? '—' : `${tool.health.latency_ms} ms`}
                    </td>
                    <td className="px-4 py-3 text-text-2">
                      {tool.health.last_checked_at === null ? (
                        'Never'
                      ) : (
                        <RelativeTime at={tool.health.last_checked_at} />
                      )}
                    </td>
                    <td className="tabular px-4 py-3 text-text-2">v{tool.current_version}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
