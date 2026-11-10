import { useMemo, useState } from 'react';
import { Insights, type InsightsData } from '~/components/insights';
import { EmptyState } from '~/components/ui/empty-state';
import { ErrorCard } from '~/components/ui/error-card';
import { PageHeader } from '~/components/ui/page-header';
import { SegmentedControl } from '~/components/ui/segmented-control';
import { SkeletonCard, SkeletonKpiCard } from '~/components/ui/skeleton';
import { useInsights } from '~/api/hooks';
import type { Insights as InsightsResponse } from '~/api/generated/model';
import { ANALYST_ACTION_LABELS, TYPE_LABELS } from '~/lib/labels';

export function meta() {
  return [{ title: 'Insights · trails' }];
}

type Days = 7 | 30 | 90;

const PERIODS = [
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
] as const;

const KPI_COPY: Record<
  InsightsResponse['kpis'][number]['key'],
  { label: string; context: string }
> = {
  auto_resolved: { label: 'Auto-resolved', context: 'Of decisions made by the agent alone' },
  analyst_agreed: { label: 'Analyst agreement', context: 'Of agent recommendations kept' },
  median_resolution: {
    label: 'Median time to decision',
    context: 'From dispute opened to decided',
  },
  within_window: { label: 'Decided in the window', context: 'Inside the 72-hour CBN limit' },
};

const RECOMMENDED: Record<string, string> = {
  reverse_debit: 'Reverse the debit',
  refund_duplicate: 'Refund the duplicate',
  none: 'Take no action',
  manual_review: 'Hand to a human',
};

const CHOSE: Record<string, string> = {
  reverse_debit: 'Reversed the debit',
  refund_duplicate: 'Refunded the duplicate',
  none: 'Took no action',
};

function deltaText(kpi: InsightsResponse['kpis'][number], days: Days, fallback: string): string {
  if (kpi.delta === null || Math.abs(kpi.delta) < 0.5) return fallback;
  const direction = kpi.delta > 0 ? 'Up' : 'Down';
  const size = Math.abs(kpi.delta);
  const amount =
    kpi.unit === 'percent'
      ? `${Math.round(size)} points`
      : kpi.unit === 'hours'
        ? `${size.toFixed(1)} h`
        : `${Math.round(size)} min`;
  return `${direction} ${amount} on the previous ${days} days`;
}

function toData(source: InsightsResponse, days: Days): InsightsData {
  return {
    periodLabel: `last ${days} days`,
    arrivals: source.arrivals,
    kpis: source.kpis.map((kpi) => ({
      label: KPI_COPY[kpi.key].label,
      value: kpi.value,
      unit: kpi.unit,
      context: deltaText(kpi, days, KPI_COPY[kpi.key].context),
      trend: kpi.trend,
    })),
    types: source.types.map((row) => ({
      type: TYPE_LABELS[row.type],
      cases: row.cases,
      autoResolvedPercent: row.auto_resolved_percent,
      agreementPercent: row.agreement_percent,
      medianMinutes: row.median_minutes,
    })),
    overrides: source.overrides.map((row) => ({
      id: row.dispute_id,
      type: row.classified_type ? TYPE_LABELS[row.classified_type] : 'Unclassified',
      agentSaid: row.agent_recommended
        ? (RECOMMENDED[row.agent_recommended] ?? '')
        : 'No recommendation',
      analystDid: row.analyst_chose
        ? (CHOSE[row.analyst_chose] ?? ANALYST_ACTION_LABELS.override)
        : ANALYST_ACTION_LABELS.override,
      reason: row.reason ?? 'No reason given',
    })),
  };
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
      <SkeletonCard className="h-64" />
    </div>
  );
}

export default function InsightsRoute() {
  const [days, setDays] = useState<Days>(30);
  const insights = useInsights(days);
  const data = useMemo(
    () => (insights.data ? toData(insights.data, days) : null),
    [insights.data, days],
  );

  const period = (
    <SegmentedControl
      label="Period"
      value={String(days)}
      options={PERIODS}
      onChange={(value) => setDays(Number(value) as Days)}
    />
  );

  if (insights.isLoading) {
    return (
      <>
        <PageHeader title="Insights" subtitle="How the agent and your team are performing." />
        <Loading />
      </>
    );
  }

  if (insights.isError || !data || !insights.data) {
    return (
      <>
        <PageHeader title="Insights" actions={period} />
        <ErrorCard
          title="Couldn't load insights"
          message="Something went wrong on our side. Try again."
          code={insights.error instanceof Error ? insights.error.name : undefined}
          onRetry={() => void insights.refetch()}
          retrying={insights.isFetching}
        />
      </>
    );
  }

  if (
    insights.data.types.length === 0 &&
    insights.data.arrivals.every((line) => line.every((n) => n === 0))
  ) {
    return (
      <>
        <PageHeader
          title="Insights"
          subtitle="How the agent and your team are performing."
          actions={period}
        />
        <div className="rounded-lg border border-border bg-surface">
          <EmptyState
            icon="nav.insights"
            title="Nothing to measure yet"
            description="Insights appear once cases have been opened in this period."
          />
        </div>
      </>
    );
  }

  return <Insights data={data} period={period} />;
}
