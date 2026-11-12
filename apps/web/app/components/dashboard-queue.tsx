import { Link } from 'react-router';
import { formatNaira } from '@trails/shared';
import type { DashboardData } from '~/components/dashboard';
import { Sparkline } from '~/components/charts/sparkline';
import { buttonStyles } from '~/components/ui/button';
import { ConfidenceMeter } from '~/components/ui/confidence-meter';
import { KpiCard } from '~/components/ui/kpi-card';
import { Money } from '~/components/ui/money';
import { SlaRing, slaState } from '~/components/ui/sla-ring';
import { cn } from '~/lib/cn';
import { paths } from '~/lib/paths';

export function SummaryTiles({ data }: { data: DashboardData }) {
  const { trends } = data;
  const delta = data.autoResolvedDelta;
  const autoContext =
    delta === null || Math.round(Math.abs(delta)) === 0
      ? 'Share of decisions, last 7 days'
      : `${delta > 0 ? 'Up' : 'Down'} ${Math.round(Math.abs(delta))} points on yesterday`;
  return (
    <div className="grid grid-cols-4 gap-4">
      <KpiCard
        label="Awaiting decision"
        value={data.awaitingCount}
        context="Waiting for a decision"
        chart={<Sparkline data={trends.awaiting} label="Awaiting decision, last 7 days" />}
      />
      <KpiCard
        label="Overdue or due in 12h"
        value={data.atRiskCount}
        context="Past due, or due within 12 hours"
        chart={<Sparkline data={trends.atRisk} label="Cases at risk, last 7 days" />}
      />
      <KpiCard
        label="Value in review"
        value={data.valueInReviewMinor}
        format={(v) => formatNaira(Math.round(v)).replace(/\.00$/, '')}
        context={`Across ${data.awaitingCount} ${data.awaitingCount === 1 ? 'case' : 'cases'}`}
      />
      <KpiCard
        label="Auto-resolved"
        value={data.autoResolvedPercent}
        format={(v) => `${Math.round(v)}%`}
        context={autoContext}
        chart={<Sparkline data={data.autoResolvedTrend} label="Auto-resolved, last 7 days" />}
      />
    </div>
  );
}

const HEADERS = ['Reference', 'Case type', 'Amount', 'Agent recommends', 'Deadline', ''] as const;

export function CasesPanel({
  data,
  canDecide = true,
}: {
  data: DashboardData;
  canDecide?: boolean;
}) {
  const { now } = data;
  const rows = [...data.queue].sort((x, y) => x.slaDueAt - y.slaDueAt);
  const hasEscalated = rows.some((item) => item.state === 'escalated');
  const hasAwaiting = rows.some((item) => item.state !== 'escalated');

  return (
    <section
      aria-label="Cases awaiting decision"
      className="overflow-hidden rounded-lg border border-border bg-surface shadow-card"
    >
      <header className="flex items-start justify-between gap-4 px-6 py-5">
        <div className="flex flex-col gap-1">
          <h2 className="text-h2 font-semibold">
            {canDecide ? 'Cases awaiting your decision' : 'Cases awaiting a decision'}
          </h2>
          <p className="text-small text-text-3">
            {canDecide
              ? 'Ordered by deadline. The agent advises; you decide.'
              : 'Ordered by deadline. The agent advises; an analyst decides.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {hasEscalated ? (
            <Link
              to={`${paths.cases}?state=escalated`}
              className={buttonStyles({ size: 'sm', variant: 'ghost' })}
            >
              Escalated cases
            </Link>
          ) : null}
          <Link
            to={`${paths.cases}?state=${hasAwaiting || !hasEscalated ? 'awaiting_review' : 'escalated'}`}
            className={buttonStyles({ size: 'sm', variant: 'secondary' })}
          >
            View all cases
          </Link>
        </div>
      </header>
      <table className="w-full table-fixed border-collapse text-left">
        <colgroup>
          <col className="w-[16%]" />
          <col className="w-[20%]" />
          <col className="w-[14%]" />
          <col className="w-[24%]" />
          <col className="w-[16%]" />
          <col className="w-[10%]" />
        </colgroup>
        <thead>
          <tr className="bg-surface-2 text-caption text-text-3">
            {HEADERS.map((header, index) => (
              <th
                key={index}
                scope="col"
                className={cn('px-6 py-2.5 font-medium', header === 'Amount' && 'text-right')}
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.length === 0 ? (
            <tr>
              <td
                colSpan={HEADERS.length}
                className="px-6 py-10 text-center text-small text-text-3"
              >
                Nothing is waiting for a decision.
              </td>
            </tr>
          ) : (
            rows.map((item) => {
              const state = slaState(item.slaDueAt, now, item.createdAt);
              return (
                <tr
                  key={item.id}
                  className="transition-colors duration-fast ease-standard hover:bg-surface-2"
                >
                  <td className="px-6 py-4">
                    <span className="block truncate text-body font-medium">{item.reference}</span>
                  </td>
                  <td className="px-6 py-4">
                    <span className="inline-flex h-7.25 items-center whitespace-nowrap rounded-full border border-border-strong px-3 text-caption text-text-2">
                      {item.caseType}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-right">
                    {item.amountMinor === null ? (
                      <span className="text-small text-text-3">Not stated</span>
                    ) : (
                      <Money minor={item.amountMinor} className="text-body font-medium" />
                    )}
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex flex-col gap-1">
                      <span className="text-small">
                        {item.state === 'escalated' ? 'Escalated: ' : ''}
                        {item.outcomeLabel ?? 'No recommendation yet'}
                      </span>
                      {item.confidence === null ? null : (
                        <ConfidenceMeter value={item.confidence} />
                      )}
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <SlaRing dueAt={item.slaDueAt} now={now} startedAt={item.createdAt} />
                    <span className="sr-only">{state.label}</span>
                  </td>
                  <td className="px-6 py-4 text-right">
                    <Link
                      to={paths.case(item.id)}
                      className={buttonStyles({
                        size: 'sm',
                        variant: 'primary',
                      })}
                    >
                      {canDecide ? 'Review' : 'Open'}
                      <span className="sr-only"> {item.reference}</span>
                    </Link>
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
      <footer className="flex items-center justify-between border-t border-border px-6 py-3 text-small text-text-3">
        <span>
          {rows.length === data.awaitingCount
            ? `${rows.length} ${rows.length === 1 ? 'case' : 'cases'}`
            : `Showing ${rows.length} of ${data.awaitingCount} cases`}
        </span>
        <span>Deadlines come from each case type</span>
      </footer>
    </section>
  );
}
