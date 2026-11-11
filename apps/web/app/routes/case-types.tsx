import { useState } from 'react';
import { Link } from 'react-router';
import { useListCaseTypes } from '~/api/generated/case-types/case-types';
import { ApiError } from '~/api/errors';
import { AppIcon } from '~/components/app-icon';
import { NewCaseTypeDialog } from '~/components/case-types/new-case-type-dialog';
import { PackGallery } from '~/components/case-types/pack-gallery';
import { Button } from '~/components/ui/button';
import { EmptyState } from '~/components/ui/empty-state';
import { ErrorCard } from '~/components/ui/error-card';
import { PageHeader } from '~/components/ui/page-header';
import { RelativeTime } from '~/components/ui/relative-time';
import { SkeletonTableRows } from '~/components/ui/skeleton';
import { usePermissions } from '~/lib/use-permissions';

export function meta() {
  return [{ title: 'Case types · trails' }];
}

export default function CaseTypes() {
  const list = useListCaseTypes();
  const permissions = usePermissions();
  const canManage = permissions.has('case_types.manage');
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHeader
        title="Case types"
        subtitle="What the agent investigates, which tools it may use, and the rules that decide what happens next."
        actions={
          canManage ? (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <AppIcon name="common.plus" size={16} />
              New case type
            </Button>
          ) : undefined
        }
      />
      {list.isError ? (
        <ErrorCard
          message={
            list.error instanceof ApiError ? list.error.message : 'Case types could not be loaded.'
          }
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-surface shadow-card">
          <table className="w-full text-left text-small">
            <caption className="sr-only">Case types</caption>
            <thead className="border-b border-border bg-surface-2 text-caption text-text-3">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">
                  Case type
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Version
                </th>
                <th scope="col" className="px-4 py-3 text-right font-medium">
                  Open cases
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  Updated
                </th>
              </tr>
            </thead>
            <tbody>
              {list.isPending ? (
                <tr>
                  <td colSpan={4} className="p-0">
                    <SkeletonTableRows rows={3} columns={4} />
                  </td>
                </tr>
              ) : list.data.items.length === 0 ? (
                <tr>
                  <td colSpan={4}>
                    <EmptyState
                      icon="nav.case_types"
                      title="No case types yet"
                      description={
                        canManage
                          ? 'Create one from scratch, or start from one of the packs below.'
                          : 'Ask an admin to set one up.'
                      }
                    />
                  </td>
                </tr>
              ) : (
                list.data.items.map((item) => (
                  <tr
                    key={item.id}
                    className="border-b border-border last:border-0 hover:bg-surface-2"
                  >
                    <td className="px-4 py-3">
                      <Link
                        to={`/dashboard/case-types/${item.id}`}
                        className="font-medium hover:underline focus-visible:underline"
                      >
                        {item.name}
                      </Link>
                      <p className="font-mono text-code text-text-3">{item.key}</p>
                    </td>
                    <td className="tabular px-4 py-3 text-text-2">
                      {item.current_version === null ? 'Unpublished' : `v${item.current_version}`}
                    </td>
                    <td className="tabular px-4 py-3 text-right">{item.open_cases}</td>
                    <td className="px-4 py-3 text-text-2">
                      <RelativeTime at={item.updated_at} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
      {canManage ? (
        <section aria-labelledby="packs-heading" className="mt-8 flex flex-col gap-4">
          <div>
            <h2 id="packs-heading" className="text-h3">
              Start from a pack
            </h2>
            <p className="text-small text-text-3">
              A pack brings a ready case type with its tools, outcomes and rules. You choose the
              connection its tools call.
            </p>
          </div>
          <PackGallery />
        </section>
      ) : null}
      <NewCaseTypeDialog open={creating} onClose={() => setCreating(false)} />
    </>
  );
}
