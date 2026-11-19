import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { Currency } from '@trails/shared';
import type { AreaPoint } from '~/components/charts/area-chart';
import { ThroughputColumns } from '~/components/echarts/charts';
import { CasesPanel, SummaryTiles } from '~/components/dashboard-queue';
import type { StackRow, StackSegment } from '~/components/charts/stacked-bars';
import { IntegrityBadge } from '~/components/trace/integrity-badge';
import { buttonStyles } from '~/components/ui/button';
import { PageHeader } from '~/components/ui/page-header';
import { RelativeTime } from '~/components/ui/relative-time';
import { cn } from '~/lib/cn';
import { paths } from '~/lib/paths';

export interface QueueItem {
  id: string;
  reference: string;
  caseType: string;
  amountMinor: number | null;
  currency: Currency;
  state: string;
  createdAt: number;
  slaDueAt: number;
  outcomeLabel: string | null;
  confidence: number | null;
}

export interface DashboardData {
  now: number;
  queue: readonly QueueItem[];
  awaitingCount: number;
  atRiskCount: number;
  inquiries?: { open: number; overdue: number };
  autoResolvedPercent: number;
  autoResolvedDelta: number | null;
  autoResolvedTrend: readonly number[];
  trends: { awaiting: readonly number[]; atRisk: readonly number[] };
  valueInReviewMinor: number;
  throughput: readonly AreaPoint[];
  outcomeSegments: readonly StackSegment[];
  outcomeRows: readonly StackRow[];
  audit: { verified: boolean; steps: number; checkedAt: number; brokenAt?: number } | null;
}

function Card({
  title,
  action,
  children,
  className,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('rounded-lg border border-border bg-surface shadow-card', className)}>
      <header className="flex items-center justify-between gap-3 px-5 pt-4">
        <h2 className="text-h3">{title}</h2>
        {action}
      </header>
      <div className="p-5">{children}</div>
    </section>
  );
}

function OutcomeList({ rows }: { rows: readonly StackRow[] }) {
  const ranked = rows
    .map((row) => {
      const total = Object.values(row.values).reduce((sum, value) => sum + (value ?? 0), 0);
      const auto = row.values.auto ?? 0;
      return { label: row.label, total, share: total === 0 ? 0 : Math.round((auto / total) * 100) };
    })
    .sort((a, b) => b.total - a.total);
  return (
    <ul className="flex flex-col gap-4">
      {ranked.map((row) => (
        <li key={row.label} className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-small">{row.label}</span>
            <span className="tabular text-small text-text-2">
              {row.share}%<span className="text-text-3"> of {row.total}</span>
            </span>
          </div>
          <span className="h-1.5 overflow-hidden rounded-full bg-surface-3">
            <span
              className="block h-full rounded-full bg-accent"
              style={{ width: `${row.share}%` }}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Dashboard({
  data,
  canDecide = true,
}: {
  data: DashboardData;
  canDecide?: boolean;
}) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Overview"
        subtitle={
          data.awaitingCount === 0
            ? canDecide
              ? 'All clear. Nothing is waiting on you.'
              : 'All clear. No case is waiting for a decision.'
            : canDecide
              ? `${data.awaitingCount} ${data.awaitingCount === 1 ? 'case is' : 'cases are'} waiting on you.`
              : `${data.awaitingCount} ${data.awaitingCount === 1 ? 'case is' : 'cases are'} waiting for an analyst's decision.`
        }
        className="mb-0"
      />

      <SummaryTiles data={data} />
      <CasesPanel data={data} canDecide={canDecide} />

      <div className="grid grid-cols-3 gap-6">
        <Card title="Investigations finished, last 24 hours" className="col-span-2">
          <ThroughputColumns data={data.throughput} height={240} />
        </Card>
        <Card title="Auto-resolved by case type">
          <OutcomeList rows={data.outcomeRows} />
        </Card>
      </div>

      {data.audit ? (
        <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-surface px-5 py-3 shadow-card">
          <IntegrityBadge
            verified={data.audit.verified}
            steps={data.audit.steps}
            brokenAt={data.audit.brokenAt}
          />
          <span className="flex items-center gap-4 text-small text-text-3">
            <span>
              Last checked <RelativeTime at={data.audit.checkedAt} now={data.now} />
            </span>
            <Link to={paths.audit} className={buttonStyles({ size: 'sm', variant: 'ghost' })}>
              Open audit
            </Link>
          </span>
        </div>
      ) : null}
    </div>
  );
}
