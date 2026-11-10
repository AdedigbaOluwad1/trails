import { useState } from 'react';
import { useGetPlatformHealth, useGetPlatformMetrics } from '~/api/generated/platform/platform';
import { Sparkline } from '~/components/charts/sparkline';
import { SegmentedControl } from '~/components/ui/segmented-control';
import { ApiError } from '~/api/errors';
import { ErrorCard } from '~/components/ui/error-card';
import { KpiCard } from '~/components/ui/kpi-card';
import { PageHeader } from '~/components/ui/page-header';
import { SectionCard } from '~/components/ui/section-card';
import { SkeletonKpiCard } from '~/components/ui/skeleton';
import { cn } from '~/lib/cn';
import { relativeTime } from '~/lib/format';

export function meta() {
  return [{ title: 'Platform health · trails' }];
}

const HEALTH_DOTS = {
  green: { label: 'Healthy', dot: 'bg-success' },
  amber: { label: 'Drifted', dot: 'bg-warning' },
  red: { label: 'Failing', dot: 'bg-danger' },
  unknown: { label: 'Not checked', dot: 'bg-text-3' },
} as const;

export default function PlatformHealth() {
  const health = useGetPlatformHealth({ query: { refetchInterval: 15_000 } });
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const metrics = useGetPlatformMetrics({ days });

  if (health.isError) {
    return (
      <>
        <PageHeader title="Service health" />
        <ErrorCard
          message={
            health.error instanceof ApiError ? health.error.message : 'Health could not be loaded.'
          }
          onRetry={() => void health.refetch()}
          retrying={health.isFetching}
        />
      </>
    );
  }

  const data = health.data;

  return (
    <>
      <PageHeader
        title="Service health"
        subtitle={data ? `Updated ${relativeTime(data.generated_at)}` : undefined}
      />
      <div className="grid grid-cols-4 gap-4 max-xl:grid-cols-2">
        {!data ? (
          Array.from({ length: 4 }, (_, i) => <SkeletonKpiCard key={i} />)
        ) : (
          <>
            <KpiCard
              label="Queue depth"
              value={data.queue_depth}
              context={`Oldest waiting ${data.queue_oldest_age_seconds}s`}
            />
            <KpiCard
              label="Error rate"
              value={data.error_rate * 100}
              format={(v) => `${v.toFixed(1)}%`}
              context={`${data.error_counts.last_hour} in the last hour, ${data.error_counts.last_day} today`}
            />
            <KpiCard
              label="Median latency"
              value={data.latency_ms.p50}
              format={(v) => `${Math.round(v)} ms`}
              context={`p95 ${data.latency_ms.p95} ms, p99 ${data.latency_ms.p99} ms`}
            />
            <KpiCard
              label="Active workspaces"
              value={data.active_workspaces}
              context={`${data.suspended_workspaces} suspended`}
            />
          </>
        )}
      </div>
      <SectionCard
        title="Tool health across workspaces"
        description="Counts by colour. No tool names, no tenant content."
        className="mt-6"
      >
        {data ? (
          <ul className="grid grid-cols-4 gap-4 max-md:grid-cols-2">
            {(Object.keys(HEALTH_DOTS) as (keyof typeof HEALTH_DOTS)[]).map((key) => (
              <li key={key} className="flex items-center gap-3">
                <span className={cn('size-3 rounded-full', HEALTH_DOTS[key].dot)} aria-hidden />
                <span className="tabular text-h2">{data.tool_health[key]}</span>
                <span className="text-small text-text-2">{HEALTH_DOTS[key].label}</span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="h-6" />
        )}
      </SectionCard>
      <SectionCard
        title="Usage"
        description="Totals across all workspaces. Counts only."
        className="mt-6"
        action={
          <SegmentedControl
            label="Period"
            value={String(days) as '7' | '30' | '90'}
            onChange={(value) => setDays(Number(value) as 7 | 30 | 90)}
            options={[
              { value: '7', label: '7 days' },
              { value: '30', label: '30 days' },
              { value: '90', label: '90 days' },
            ]}
          />
        }
      >
        {metrics.isError ? (
          <p className="text-small text-danger">Usage could not be loaded.</p>
        ) : !metrics.data ? (
          <div className="h-16" />
        ) : (
          <ul className="grid grid-cols-3 gap-6 max-md:grid-cols-1">
            {[
              {
                label: 'Cases opened',
                total: metrics.data.totals.cases_opened,
                series: metrics.data.daily.map((d) => d.cases_opened),
              },
              {
                label: 'Investigations',
                total: metrics.data.totals.investigations,
                series: metrics.data.daily.map((d) => d.investigations),
              },
              {
                label: 'Tokens',
                total: metrics.data.totals.tokens,
                series: metrics.data.daily.map((d) => d.tokens),
              },
            ].map((item) => (
              <li key={item.label} className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-caption text-text-3">{item.label}</p>
                  <p className="tabular text-h2">{item.total.toLocaleString('en-NG')}</p>
                </div>
                <Sparkline
                  data={item.series}
                  label={`${item.label} per day`}
                  width={120}
                  height={40}
                />
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </>
  );
}
