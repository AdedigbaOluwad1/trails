import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useListCases } from '~/api/generated/cases/cases';
import { CASE_TABS, caseTabFor, stateQueryFor } from '~/lib/case-tabs';
import { ApiError } from '~/api/errors';
import { AppIcon } from '~/components/app-icon';
import { NewCaseDialog } from '~/components/case/new-case-dialog';
import { Button } from '~/components/ui/button';
import { EmptyState } from '~/components/ui/empty-state';
import { ErrorCard } from '~/components/ui/error-card';
import { Input } from '~/components/ui/field';
import { Money } from '~/components/ui/money';
import { PageHeader } from '~/components/ui/page-header';
import { RelativeTime } from '~/components/ui/relative-time';
import { SkeletonTableRows } from '~/components/ui/skeleton';
import { StatusPill } from '~/components/ui/status-pill';
import { shortRef } from '~/lib/format';
import { TablePagination } from '~/components/ui/table-pagination';
import { Tabs, TabsList, TabsTrigger } from '~/components/ui/tabs';
import { usePermissions } from '~/lib/use-permissions';
import { cn } from '~/lib/cn';

export function meta() {
  return [{ title: 'Cases · trails' }];
}

export default function Cases() {
  const [params, setParams] = useSearchParams();
  const permissions = usePermissions();
  const content = permissions.has('cases.view_content');
  const [creating, setCreating] = useState(false);
  const tab = caseTabFor(params.get('state'));
  const stateQuery = stateQueryFor(tab);
  const q = params.get('q') ?? '';
  const page = Math.max(1, Number(params.get('page') ?? 1));
  const pageSize = Number(params.get('page_size') ?? 25);
  const [search, setSearch] = useState(q);

  const cases = useListCases({
    ...(stateQuery ? { state: stateQuery } : {}),
    ...(q ? { q } : {}),
    page,
    page_size: pageSize,
  });

  const update = (patch: Record<string, string | null>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(patch)) {
          if (value === null || value === '') next.delete(key);
          else next.set(key, value);
        }
        return next;
      },
      { replace: true },
    );

  useEffect(() => {
    if (search === q) return;
    const timer = window.setTimeout(() => update({ q: search, page: null }), 250);
    return () => window.clearTimeout(timer);
  });

  const columns = content ? 7 : 5;
  const now = Date.now();

  return (
    <>
      <PageHeader
        title="Cases"
        actions={
          permissions.has('cases.create') ? (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <AppIcon name="common.plus" size={16} />
              New case
            </Button>
          ) : undefined
        }
        subtitle={
          content
            ? 'Everything the agent is working on or has decided.'
            : 'Status and deadlines, so you can answer customers.'
        }
      />
      <Tabs
        value={tab.value}
        onValueChange={(value) => update({ state: value === 'all' ? null : value, page: null })}
        className="mb-4"
      >
        <TabsList
          label="Filter cases by state"
          trailing={
            <div className="relative w-72">
              <AppIcon
                name="common.search"
                size={16}
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-text-3"
              />
              <Input
                aria-label="Search cases"
                placeholder="Search by reference or id"
                className="pl-9"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          }
        >
          {CASE_TABS.map((t) => (
            <TabsTrigger key={t.value} value={t.value} filterOnly>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {cases.isError ? (
        <ErrorCard
          message={
            cases.error instanceof ApiError ? cases.error.message : 'Cases could not be loaded.'
          }
          onRetry={() => void cases.refetch()}
          retrying={cases.isFetching}
        />
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-surface shadow-card">
          <table className="w-full text-left text-small">
            <caption className="sr-only">Cases</caption>
            <thead className="border-b border-border bg-surface-2 text-caption text-text-3">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Case
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  State
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Amount
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Outcome
                </th>
                {content ? (
                  <>
                    <th scope="col" className="px-4 py-2 text-right font-medium">
                      Confidence
                    </th>
                    <th scope="col" className="px-4 py-2 font-medium">
                      Waiting on
                    </th>
                  </>
                ) : null}
                <th scope="col" className="px-4 py-2 font-medium">
                  Due
                </th>
              </tr>
            </thead>
            <tbody>
              {cases.isPending ? (
                <tr>
                  <td colSpan={columns} className="p-0">
                    <SkeletonTableRows rows={6} columns={columns} />
                  </td>
                </tr>
              ) : cases.data.items.length === 0 ? (
                <tr>
                  <td colSpan={columns}>
                    <EmptyState
                      icon="nav.cases"
                      title={q || stateQuery ? 'No cases match' : 'No cases yet'}
                      description={
                        q || stateQuery
                          ? 'Try a different state or search.'
                          : 'Cases appear here as soon as they arrive.'
                      }
                    />
                  </td>
                </tr>
              ) : (
                cases.data.items.map((item) => {
                  const late =
                    item.due_at < now && item.state !== 'resolved' && item.state !== 'rejected';
                  return (
                    <tr
                      key={item.id}
                      className="border-b border-border last:border-0 hover:bg-surface-2"
                    >
                      <td className="px-4 py-3">
                        <Link
                          to={`/dashboard/cases/${item.id}`}
                          title={item.external_ref ?? item.id}
                          className="block max-w-xs truncate font-medium hover:underline focus-visible:underline"
                        >
                          {item.external_ref ? shortRef(item.external_ref) : item.id}
                        </Link>
                        <p className="max-w-xs truncate text-text-3">{item.case_type_name}</p>
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill
                          status={item.state}
                          approval={
                            item.disposition !== 'auto_resolve'
                              ? undefined
                              : item.pending_action
                                ? 'waiting'
                                : 'applying'
                          }
                        />
                      </td>
                      <td className="px-4 py-3 text-right">
                        {item.amount_minor === null ? (
                          '—'
                        ) : (
                          <Money minor={item.amount_minor} currency={item.currency} />
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-text-2">
                        {item.outcome?.replaceAll('_', ' ') ?? '—'}
                      </td>
                      {content ? (
                        <>
                          <td className="tabular px-4 py-3 text-right">
                            {item.confidence === null
                              ? '—'
                              : `${Math.round(item.confidence * 100)}%`}
                          </td>
                          <td className="px-4 py-3">
                            {item.pending_action ? (
                              <span className="text-warning">An action to approve</span>
                            ) : (
                              <span className="text-text-3">—</span>
                            )}
                          </td>
                        </>
                      ) : null}
                      <td className={cn('px-4 py-3', late && 'text-danger')}>
                        <RelativeTime at={item.due_at} />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
          {cases.data ? (
            <TablePagination
              total={cases.data.total}
              page={cases.data.page}
              pageSize={cases.data.pageSize}
              onPageChange={(next) => update({ page: String(next) })}
              onPageSizeChange={(size) => update({ page_size: String(size), page: null })}
            />
          ) : null}
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {cases.isFetching && !cases.isPending ? 'Refreshing cases' : ''}
      </span>
      <NewCaseDialog open={creating} onClose={() => setCreating(false)} />
    </>
  );
}
