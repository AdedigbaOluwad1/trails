import { useState } from 'react';
import { useListPacks } from '~/api/generated/packs/packs';
import type { PackSummary } from '~/api/generated/model';
import { ApiError } from '~/api/errors';
import { ImportPackDialog } from '~/components/case-types/import-pack-dialog';
import { Button } from '~/components/ui/button';
import { ErrorCard } from '~/components/ui/error-card';
import { SkeletonCard } from '~/components/ui/skeleton';

export function PackGallery({ disabled = false }: { disabled?: boolean }) {
  const packs = useListPacks();
  const [selected, setSelected] = useState<PackSummary | null>(null);

  if (packs.isLoading) return <SkeletonCard />;
  if (packs.isError) {
    return (
      <ErrorCard
        message={
          packs.error instanceof ApiError ? packs.error.message : 'Packs could not be loaded.'
        }
        onRetry={() => void packs.refetch()}
        retrying={packs.isFetching}
      />
    );
  }

  return (
    <>
      <ul className="grid grid-cols-3 gap-4 max-lg:grid-cols-2 max-md:grid-cols-1">
        {(packs.data?.items ?? []).map((pack) => (
          <li
            key={pack.key}
            className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 shadow-card"
          >
            <div className="flex flex-col gap-1">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-body font-medium">{pack.name}</h3>
                {pack.imported ? (
                  <span className="rounded-full bg-success-soft px-2 py-0.5 text-caption text-success">
                    Added
                  </span>
                ) : null}
              </div>
              <p className="text-small text-text-2">{pack.description}</p>
            </div>
            <p className="text-small text-text-3">
              {pack.tool_count} {pack.tool_count === 1 ? 'tool' : 'tools'}
            </p>
            <div className="mt-auto">
              <Button
                variant="secondary"
                size="sm"
                disabled={disabled}
                onClick={() => setSelected(pack)}
              >
                {pack.imported ? 'Add again' : 'Use this pack'}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <ImportPackDialog pack={selected} onClose={() => setSelected(null)} />
    </>
  );
}
