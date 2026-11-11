import type { Db } from '../db/client';
import {
  countWorkspacesByStatus,
  listDailyCountersAcrossWorkspaces,
  listGaugesAcrossWorkspaces,
  listPeriodTotalsAcrossWorkspaces,
} from '../db/repos/platform';
import {
  COUNTER_METRICS,
  LATENCY_METRICS,
  TOOL_HEALTH_COLOURS,
  dayPeriod,
  hourPeriod,
} from './platformCounters';

export const SMALL_NUMBER_THRESHOLD = 5;

export function bucketCount(value: number) {
  return value < SMALL_NUMBER_THRESHOLD
    ? { value: null, below_threshold: true }
    : { value, below_threshold: false };
}

export function suppressSmall(value: number) {
  return value < SMALL_NUMBER_THRESHOLD ? 0 : value;
}

const MS_PER_DAY = 86_400_000;

export function percentiles(totals: Map<string, number>) {
  const rows = LATENCY_METRICS.map((entry) => ({
    upper: entry.upper,
    count: totals.get(entry.metric) ?? 0,
  }));
  const all = rows.reduce((sum, row) => sum + row.count, 0);
  const at = (fraction: number) => {
    if (all === 0) return 0;
    let seen = 0;
    for (const row of rows) {
      seen += row.count;
      if (seen / all >= fraction) return row.upper;
    }
    return rows[rows.length - 1]?.upper ?? 0;
  };
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99) };
}

function toMap(rows: { metric: string; total: number }[]) {
  return new Map(rows.map((row) => [row.metric, Number(row.total)]));
}

export async function getPlatformMetrics(db: Db, days: number, now: number) {
  const dates = Array.from({ length: days }, (_, index) =>
    dayPeriod(now - (days - 1 - index) * MS_PER_DAY),
  );
  const first = dates[0] ?? dayPeriod(now);
  const rows = await listDailyCountersAcrossWorkspaces(db, first);
  const byDay = new Map<string, Map<string, number>>();
  const latency = new Map<string, number>();
  const totals = new Map<string, number>();
  for (const row of rows) {
    const total = Number(row.total);
    const day = byDay.get(row.period) ?? new Map<string, number>();
    day.set(row.metric, total);
    byDay.set(row.period, day);
    totals.set(row.metric, (totals.get(row.metric) ?? 0) + total);
    if (row.metric.startsWith('latency_le_')) {
      latency.set(row.metric, (latency.get(row.metric) ?? 0) + total);
    }
  }
  const pick = (map: Map<string, number> | undefined, metric: string) =>
    suppressSmall(map?.get(metric) ?? 0);
  return {
    days,
    daily: dates.map((date) => {
      const day = byDay.get(date);
      return {
        date,
        cases_opened: pick(day, COUNTER_METRICS.casesOpened),
        investigations: pick(day, COUNTER_METRICS.investigations),
        tokens: pick(day, COUNTER_METRICS.tokens),
        errors: pick(day, COUNTER_METRICS.queueErrors),
      };
    }),
    totals: {
      cases_opened: pick(totals, COUNTER_METRICS.casesOpened),
      investigations: pick(totals, COUNTER_METRICS.investigations),
      tokens: pick(totals, COUNTER_METRICS.tokens),
      cost_minor: pick(totals, COUNTER_METRICS.costMinor),
    },
    latency_ms: percentiles(latency),
  };
}

export async function getPlatformHealth(db: Db, now: number) {
  const [gauges, statuses, today, hour] = await Promise.all([
    listGaugesAcrossWorkspaces(db),
    countWorkspacesByStatus(db),
    listPeriodTotalsAcrossWorkspaces(db, dayPeriod(now)),
    listPeriodTotalsAcrossWorkspaces(db, hourPeriod(now)),
  ]);
  const gaugeSum = (metric: string) =>
    gauges.filter((g) => g.metric === metric).reduce((sum, g) => sum + g.value, 0);
  const gaugeMax = (metric: string) =>
    gauges.filter((g) => g.metric === metric).reduce((max, g) => Math.max(max, g.value), 0);
  const day = toMap(today);
  const errorsToday = day.get(COUNTER_METRICS.queueErrors) ?? 0;
  const runsToday = day.get(COUNTER_METRICS.investigations) ?? 0;
  const latency = new Map<string, number>();
  for (const [metric, total] of day) {
    if (metric.startsWith('latency_le_')) latency.set(metric, total);
  }
  const toolHealth = Object.fromEntries(
    TOOL_HEALTH_COLOURS.map((colour) => [colour, gaugeSum(`tool_health_${colour}`)]),
  ) as Record<(typeof TOOL_HEALTH_COLOURS)[number], number>;
  const statusCount = (status: string) => statuses.find((s) => s.status === status)?.total ?? 0;
  return {
    generated_at: now,
    queue_depth: gaugeSum('queue_depth'),
    queue_oldest_age_seconds: gaugeMax('queue_oldest_age_seconds'),
    error_counts: {
      last_hour: toMap(hour).get(COUNTER_METRICS.queueErrors) ?? 0,
      last_day: errorsToday,
    },
    error_rate: errorsToday + runsToday === 0 ? 0 : errorsToday / (errorsToday + runsToday),
    latency_ms: percentiles(latency),
    tool_health: toolHealth,
    active_workspaces: statusCount('active'),
    suspended_workspaces: statusCount('suspended'),
  };
}
