import { useMemo } from 'react';
import { Link } from 'react-router';
import { Dashboard, type DashboardData } from '~/components/dashboard';
import { buttonStyles } from '~/components/ui/button';
import { EmptyState } from '~/components/ui/empty-state';
import { ErrorCard } from '~/components/ui/error-card';
import { PageHeader } from '~/components/ui/page-header';
import { SkeletonCard, SkeletonKpiCard } from '~/components/ui/skeleton';
import { useIntegrity, useMetrics, useOverview } from '~/api/hooks';
import { paths } from '~/lib/paths';
import { usePermissions } from '~/lib/use-permissions';
import type { StackRow } from '~/components/charts/stacked-bars';

export function meta() {
  return [{ title: 'Overview · trails' }];
}

function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <SkeletonKpiCard />
        <SkeletonKpiCard />
        <SkeletonKpiCard />
        <SkeletonKpiCard />
      </div>
      <SkeletonCard className="h-80" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <SkeletonCard className="h-72 lg:col-span-2" />
        <SkeletonCard className="h-72" />
      </div>
    </div>
  );
}

export default function Overview() {
  const overview = useOverview();
  const metrics = useMetrics();
  const permissions = usePermissions();
  const integrity = useIntegrity(permissions.can('audit.view'));

  const throughput = useMemo(() => {
    const hour = new Date().getHours();
    return (metrics.data?.throughput_by_hour ?? []).map((entry, index) => ({
      label: `${String((hour - (23 - index) + 24) % 24).padStart(2, '0')}:00`,
      value: entry.count,
    }));
  }, [metrics.data]);

  const outcomeRows = useMemo<StackRow[]>(
    () =>
      (metrics.data?.outcomes_by_type ?? []).map((entry) => ({
        label: entry.type,
        values: entry.values,
      })),
    [metrics.data],
  );

  const data = useMemo<DashboardData | null>(() => {
    if (!overview.data) return null;
    const o = overview.data;
    return {
      now: o.now,
      queue: o.queue.map((item) => ({
        id: item.id,
        reference: item.reference,
        caseType: item.case_type,
        amountMinor: item.amount_minor,
        currency: item.currency,
        state: item.state,
        createdAt: item.created_at,
        slaDueAt: item.sla_due_at,
        outcomeLabel: item.outcome_label,
        confidence: item.confidence,
      })),
      awaitingCount: o.awaiting_count,
      atRiskCount: o.at_risk_count,
      inquiries: o.inquiries,
      autoResolvedPercent: o.auto_resolved_percent,
      autoResolvedDelta: o.auto_resolved_delta,
      autoResolvedTrend: o.trends.auto_resolved,
      trends: { awaiting: o.trends.awaiting, atRisk: o.trends.at_risk },
      valueInReviewMinor: o.value_in_review_minor,
      throughput,
      outcomeSegments: [],
      outcomeRows,
      audit: integrity.data
        ? {
            verified: integrity.data.verified,
            steps: integrity.data.steps_checked,
            checkedAt: integrity.data.checked_at,
            brokenAt: integrity.data.broken?.seq,
          }
        : null,
    };
  }, [overview.data, throughput, outcomeRows, integrity.data]);

  if (overview.isLoading || metrics.isLoading) {
    return (
      <>
        <PageHeader title="Overview" />
        <Loading />
      </>
    );
  }

  if (overview.isError || !data) {
    return (
      <>
        <PageHeader title="Overview" />
        <ErrorCard
          title="Couldn't load the overview"
          message="Something went wrong on our side. Try again."
          code={overview.error instanceof Error ? overview.error.name : undefined}
          onRetry={() => void overview.refetch()}
          retrying={overview.isFetching}
        />
      </>
    );
  }

  const total = Object.values(metrics.data?.counts_by_status ?? {}).reduce(
    (sum, value) => sum + value,
    0,
  );
  if (total === 0) {
    return (
      <>
        <PageHeader title="Overview" subtitle="Nothing to show yet." />
        <div className="rounded-lg border border-border bg-surface">
          <EmptyState
            icon="nav.cases"
            title="No cases yet"
            description={
              permissions.has('case_types.manage')
                ? 'Cases arrive from your systems through the API. Set up a case type and an API key to send the first one.'
                : 'Cases arrive from your systems. Once one is sent, it shows up here. Ask an admin if you expected cases by now.'
            }
            action={
              permissions.has('case_types.manage') ? (
                <Link to={paths.caseTypes} className={buttonStyles({ variant: 'primary' })}>
                  Set up a case type
                </Link>
              ) : undefined
            }
          />
        </div>
      </>
    );
  }

  return <Dashboard data={data} canDecide={permissions.has('decisions.override')} />;
}
