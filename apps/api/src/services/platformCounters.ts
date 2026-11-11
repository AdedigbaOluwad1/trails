import { runAtomically } from '../db/batch';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import { counterAdd, counterSet } from '../db/repos/platform';

export const COUNTER_METRICS = {
  casesOpened: 'cases_opened',
  investigations: 'investigations',
  tokens: 'tokens',
  costMinor: 'cost_minor',
  actionsSent: 'actions_sent',
  queueErrors: 'queue_errors',
} as const;

export const GAUGE_PERIOD = 'now';

export const LATENCY_BUCKETS_MS = [250, 1000, 5000, 20000, 60000] as const;

export const TOOL_HEALTH_COLOURS = ['unknown', 'green', 'amber', 'red'] as const;
export type ToolHealthColour = (typeof TOOL_HEALTH_COLOURS)[number];

export function dayPeriod(now: number) {
  return new Date(now).toISOString().slice(0, 10);
}

export function latencyMetric(latencyMs: number) {
  const bound = LATENCY_BUCKETS_MS.find((limit) => latencyMs <= limit);
  return `latency_le_${bound ?? 'inf'}`;
}

export const LATENCY_METRICS = [
  ...LATENCY_BUCKETS_MS.map((limit) => ({ metric: `latency_le_${limit}`, upper: limit })),
  { metric: 'latency_le_inf', upper: LATENCY_BUCKETS_MS[LATENCY_BUCKETS_MS.length - 1]! },
];

export interface CounterDeps {
  db: Db;
  scope: Scope;
  now?: () => number;
}

async function guarded(run: () => Promise<void>) {
  try {
    await run();
  } catch {
    console.error(JSON.stringify({ level: 'error', msg: 'platform_counter_failed' }));
  }
}

export function hourPeriod(now: number) {
  return new Date(now).toISOString().slice(0, 13);
}

export function bumpCounter(
  deps: CounterDeps,
  metric: string,
  delta = 1,
  period: (now: number) => string = dayPeriod,
) {
  const now = (deps.now ?? Date.now)();
  return guarded(async () => {
    await counterAdd(deps.db, deps.scope, metric, period(now), delta, now);
  });
}

export function recordQueueError(deps: CounterDeps) {
  return Promise.all([
    bumpCounter(deps, COUNTER_METRICS.queueErrors),
    bumpCounter(deps, COUNTER_METRICS.queueErrors, 1, hourPeriod),
  ]);
}

export function recordInvestigationCounters(
  deps: CounterDeps,
  facts: { tokens: number; latencyMs: number },
) {
  const now = (deps.now ?? Date.now)();
  const period = dayPeriod(now);
  return guarded(() =>
    runAtomically(deps.db, [
      counterAdd(deps.db, deps.scope, COUNTER_METRICS.investigations, period, 1, now),
      counterAdd(deps.db, deps.scope, COUNTER_METRICS.tokens, period, facts.tokens, now),
      counterAdd(deps.db, deps.scope, latencyMetric(facts.latencyMs), period, 1, now),
    ]),
  );
}

export function setToolHealthCounts(deps: CounterDeps, counts: Record<ToolHealthColour, number>) {
  const now = (deps.now ?? Date.now)();
  return guarded(() =>
    runAtomically(
      deps.db,
      TOOL_HEALTH_COLOURS.map((colour) =>
        counterSet(deps.db, deps.scope, `tool_health_${colour}`, GAUGE_PERIOD, counts[colour], now),
      ),
    ),
  );
}

export function setQueueGauges(
  deps: CounterDeps,
  gauges: { depth: number; oldestAgeSeconds: number },
) {
  const now = (deps.now ?? Date.now)();
  return guarded(() =>
    runAtomically(deps.db, [
      counterSet(deps.db, deps.scope, 'queue_depth', GAUGE_PERIOD, gauges.depth, now),
      counterSet(
        deps.db,
        deps.scope,
        'queue_oldest_age_seconds',
        GAUGE_PERIOD,
        gauges.oldestAgeSeconds,
        now,
      ),
    ]),
  );
}
