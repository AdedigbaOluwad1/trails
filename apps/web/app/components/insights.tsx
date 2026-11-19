import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ThroughputHeatmap } from '~/components/echarts/charts';
import { Sparkline } from '~/components/charts/sparkline';
import { buttonStyles } from '~/components/ui/button';
import { KpiCard } from '~/components/ui/kpi-card';
import { PageHeader } from '~/components/ui/page-header';
import { cn } from '~/lib/cn';
import { paths } from '~/lib/paths';

export interface InsightsKpi {
  label: string;
  value: number;
  unit: 'percent' | 'minutes' | 'hours';
  context: string;
  trend: readonly number[];
}

export interface TypePerformance {
  type: string;
  cases: number;
  autoResolvedPercent: number;
  agreementPercent: number | null;
  medianMinutes: number;
}

export interface Override {
  id: string;
  type: string;
  agentSaid: string;
  analystDid: string;
  reason: string;
}

export interface InsightsData {
  kpis: readonly InsightsKpi[];
  arrivals?: readonly (readonly number[])[];
  periodLabel?: string;
  types: readonly TypePerformance[];
  overrides: readonly Override[];
}

function Card({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('rounded-lg border border-border bg-surface shadow-card', className)}>
      <header className="flex flex-col gap-1 px-5 pt-4">
        <h2 className="text-h3">{title}</h2>
        {description ? <p className="text-small text-text-3">{description}</p> : null}
      </header>
      <div className="p-5">{children}</div>
    </section>
  );
}

function formatKpi(kpi: InsightsKpi) {
  return (value: number) => {
    if (kpi.unit === 'percent') return `${Math.round(value)}%`;
    if (kpi.unit === 'hours') return `${value.toFixed(1)} h`;
    return `${Math.round(value)} min`;
  };
}

function Share({ value }: { value: number | null }) {
  if (value === null) return <span className="text-small text-text-3">No reviews yet</span>;
  return (
    <div className="flex items-center gap-3">
      <span className="h-1.5 w-24 overflow-hidden rounded-full bg-surface-3">
        <span
          className="block h-full rounded-full bg-(image:--ai-gradient)"
          style={{ width: `${value}%` }}
        />
      </span>
      <span className="tabular text-small">{value}%</span>
    </div>
  );
}

const TYPE_HEADERS = ['Case type', 'Cases', 'Auto-resolved', 'Analyst agreed', 'Median time'];

export function Insights({
  data,
  period,
  lead,
}: {
  data: InsightsData;
  period?: ReactNode;
  lead?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Insights"
        subtitle="How the agent and your team are performing."
        actions={period}
        className="mb-0"
      />
      {lead}

      <div className="grid grid-cols-4 gap-4">
        {data.kpis.map((kpi) => (
          <KpiCard
            key={kpi.label}
            label={kpi.label}
            value={kpi.value}
            format={formatKpi(kpi)}
            context={kpi.context}
            chart={
              <Sparkline
                data={kpi.trend}
                label={`${kpi.label}, ${data.periodLabel ?? 'last 30 days'}`}
              />
            }
          />
        ))}
      </div>

      <Card
        title="When cases arrive"
        description="Cases opened by weekday and hour. Use it to plan who is on shift."
      >
        <ThroughputHeatmap height={260} data={data.arrivals} />
      </Card>

      <section className="overflow-hidden rounded-lg border border-border bg-surface shadow-card">
        <header className="flex flex-col gap-1 px-6 py-5">
          <h2 className="text-h2 font-semibold">Performance by case type</h2>
          <p className="text-small text-text-3">
            Analyst agreed is how often your team kept the agent's recommendation.
          </p>
        </header>
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="bg-surface-2 text-caption text-text-3">
              {TYPE_HEADERS.map((header, index) => (
                <th
                  key={header}
                  scope="col"
                  className={cn('px-6 py-2 font-medium', index === 1 && 'text-right')}
                >
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {data.types.map((row) => (
              <tr
                key={row.type}
                className="transition-colors duration-fast ease-standard hover:bg-surface-2"
              >
                <td className="px-6 py-4 text-body font-medium">{row.type}</td>
                <td className="tabular px-6 py-4 text-right text-body">{row.cases}</td>
                <td className="px-6 py-4">
                  <Share value={row.autoResolvedPercent} />
                </td>
                <td className="px-6 py-4">
                  <Share value={row.agreementPercent} />
                </td>
                <td className="tabular px-6 py-4 text-body">{row.medianMinutes} min</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="overflow-hidden rounded-lg border border-border bg-surface shadow-card">
        <header className="flex items-start justify-between gap-4 px-6 py-5">
          <div className="flex flex-col gap-1">
            <h2 className="text-h2 font-semibold">Recent overrides</h2>
            <p className="text-small text-text-3">
              Cases where an analyst decided differently from the agent.
            </p>
          </div>
          <Link
            to={`${paths.audit}?tab=actions`}
            className={buttonStyles({ size: 'sm', variant: 'secondary' })}
          >
            View all overrides
          </Link>
        </header>
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="bg-surface-2 text-caption text-text-3">
              {['Case', 'Case type', 'Agent said', 'Analyst did', 'Reason'].map((header) => (
                <th key={header} scope="col" className="px-6 py-2 font-medium">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {data.overrides.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-6 py-10 text-center text-small text-text-3">
                  No overrides in this period.
                </td>
              </tr>
            ) : null}
            {data.overrides.map((row) => (
              <tr
                key={row.id}
                className="transition-colors duration-fast ease-standard hover:bg-surface-2"
              >
                <td className="px-6 py-4 font-mono text-small">{row.id}</td>
                <td className="px-6 py-4 text-body">{row.type}</td>
                <td className="px-6 py-4 text-body text-text-2">{row.agentSaid}</td>
                <td className="px-6 py-4 text-body font-medium">{row.analystDid}</td>
                <td className="px-6 py-4 text-small text-text-2">{row.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
