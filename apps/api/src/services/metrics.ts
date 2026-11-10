import {
  DISPUTE_STATUSES,
  MS_PER_HOUR,
  type ClassifiedType,
  type DisputeStatus,
} from '@trails/shared';
import type { Db } from '../db/client';
import type { Scope } from '../db/scope';
import {
  countByClassifiedType,
  countDisputesByStatus,
  countOutcomesByType,
  countOverrides,
  countSla,
  countTerminalByResolver,
  listFinishedInvestigations,
  oldestReviewCreatedAt,
  providerUsage,
  throughputByHour,
} from '../db/repos/metrics';

const HOURS = 24;

function ratio(numerator: number, denominator: number) {
  return denominator === 0 ? 0 : numerator / denominator;
}

export function percentile(sortedAscending: number[], p: number) {
  if (sortedAscending.length === 0) return 0;
  const rank = Math.ceil(p * sortedAscending.length);
  return sortedAscending[Math.min(sortedAscending.length, Math.max(1, rank)) - 1] as number;
}

function outcomeKey(status: DisputeStatus, resolvedBy: string | null) {
  switch (status) {
    case 'resolved':
      return resolvedBy === 'agent' ? 'auto' : 'analyst';
    case 'awaiting_review':
      return 'review';
    case 'escalated':
    case 'rejected':
    case 'failed':
      return status;
    default:
      return null;
  }
}

export async function computeMetrics(db: Db, scope: Scope, now: number) {
  const [
    statusRows,
    resolverRows,
    overrides,
    finished,
    sla,
    throughputRows,
    typeRows,
    usageRows,
    outcomeRows,
    oldestReview,
  ] = await Promise.all([
    countDisputesByStatus(db, scope),
    countTerminalByResolver(db, scope),
    countOverrides(db, scope),
    listFinishedInvestigations(db, scope),
    countSla(db, scope, now),
    throughputByHour(db, scope, now - HOURS * MS_PER_HOUR),
    countByClassifiedType(db, scope),
    providerUsage(db, scope),
    countOutcomesByType(db, scope),
    oldestReviewCreatedAt(db, scope),
  ]);

  const counts = Object.fromEntries(DISPUTE_STATUSES.map((s) => [s, 0])) as Record<
    DisputeStatus,
    number
  >;
  for (const row of statusRows) counts[row.status] = row.count;

  const agentTerminal = resolverRows.find((r) => r.resolvedBy === 'agent')?.count ?? 0;
  const analystTerminal = resolverRows.find((r) => r.resolvedBy === 'analyst')?.count ?? 0;

  const durations = finished
    .map((row) => (row.finishedAt as number) - row.startedAt)
    .sort((a, b) => a - b);
  const average = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : 0;

  const currentBucket = Math.floor(now / MS_PER_HOUR);
  const throughput = Array.from({ length: HOURS }, (_, hour) => ({ hour, count: 0 }));
  for (const row of throughputRows) {
    const index = Number(row.hourBucket) - (currentBucket - (HOURS - 1));
    const slot = throughput[index];
    if (slot) slot.count += row.count;
  }

  const outcomes = new Map<ClassifiedType, Record<string, number>>();
  for (const row of outcomeRows) {
    const key = outcomeKey(row.status, row.resolvedBy);
    if (!key || !row.type) continue;
    const values = outcomes.get(row.type) ?? {};
    values[key] = (values[key] ?? 0) + row.count;
    outcomes.set(row.type, values);
  }

  return {
    counts_by_status: counts,
    resolved_count: counts.resolved,
    auto_resolution_rate: ratio(agentTerminal, agentTerminal + analystTerminal),
    review_rate: ratio(
      counts.awaiting_review + counts.escalated + analystTerminal,
      finished.length,
    ),
    override_rate: ratio(overrides, analystTerminal),
    avg_investigation_ms: average,
    p50_investigation_ms: percentile(durations, 0.5),
    p95_investigation_ms: percentile(durations, 0.95),
    sla: { at_risk: sla.atRisk, breached: sla.breached },
    throughput_by_hour: throughput,
    by_type: typeRows.flatMap((r) => (r.type ? [{ type: r.type, count: r.count }] : [])),
    outcomes_by_type: [...outcomes].map(([type, values]) => ({ type, values })),
    provider_usage: usageRows.map((r) => ({
      profile: r.profile,
      model: r.model,
      count: r.count,
      avg_ms: Number(r.avgMs ?? 0),
    })),
    oldest_review_at: oldestReview,
  };
}
