import { useMemo, useState } from 'react';
import { Insights, type InsightsData } from '~/components/insights';
import { OperationsPanel } from '~/components/operations-panel';
import { EmptyState } from '~/components/ui/empty-state';
import { ErrorCard } from '~/components/ui/error-card';
import { PageHeader } from '~/components/ui/page-header';
import { SegmentedControl } from '~/components/ui/segmented-control';
import { SkeletonCard, SkeletonKpiCard } from '~/components/ui/skeleton';
import { useInsights } from '~/api/hooks';
import type { Insights as InsightsResponse } from '~/api/generated/model';
import { shortId } from '~/lib/format';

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
    context: 'From case opened to decided',
  },
  within_window: { label: 'Decided in the window', context: "Before each case's own deadline" },
};

function humanize(key: string): string {
  const text = key.replace(/[_-]+/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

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
      type: row.type,
      cases: row.cases,
      autoResolvedPercent: row.auto_resolved_percent,
      agreementPercent: row.agreement_percent,
      medianMinutes: row.median_minutes,
    })),
    overrides: source.overrides.map((row) => ({
      id: shortId(row.case_id),
      type: row.case_type ?? 'Unknown',
      agentSaid: row.agent_recommended ? humanize(row.agent_recommended) : 'No recommendation',
      analystDid: row.analyst_chose ? humanize(row.analyst_chose) : 'Overrode the agent',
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

  const median = insights.data.kpis.find((kpi) => kpi.key === 'median_resolution');
  const medianLabel = !median
    ? 'None yet'
    : median.unit === 'hours'
      ? `${median.value.toFixed(1)} h`
      : `${Math.round(median.value)} min`;
  return (
    <Insights
      data={data}
      period={period}
      lead={<OperationsPanel operations={insights.data.operations} medianLabel={medianLabel} />}
    />
  );
}
