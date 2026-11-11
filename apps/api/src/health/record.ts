import { ID_PREFIXES } from '@trails/shared';
import { runAtomically } from '../db/batch';
import type { Db } from '../db/client';
import { newId } from '../db/ids';
import type { Scope } from '../db/scope';
import {
  getToolHealth,
  listAllToolHealth,
  pruneToolChecks,
  toolCheckInsert,
  toolHealthUpsert,
} from '../db/repos/toolHealth';
import type { ToolCallRecord } from '../gateway/run';
import { setToolHealthCounts, type ToolHealthColour } from '../services/platformCounters';
import { INITIAL_HEALTH, nextHealth, type HealthSnapshot } from './state';

export const SLOW_FRACTION = 0.75;

const NOT_A_FAILURE = new Set(['not_found', 'invalid_input', 'rate_limited', 'circuit_open']);

export interface RecordDeps {
  db: Db;
  scope: Scope;
  now?: () => number;
}

export function checkFromCall(record: ToolCallRecord, timeoutMs: number) {
  const countsAsFailure = !record.ok && !NOT_A_FAILURE.has(record.error?.code ?? '');
  return {
    countable: record.ok || countsAsFailure,
    ok: record.ok,
    drift: record.drift.length > 0,
    slow: record.latency_ms > timeoutMs * SLOW_FRACTION,
    driftDetail:
      record.drift.length > 0
        ? record.drift
            .slice(0, 5)
            .map((d) => `${d.path}: ${d.problem}`)
            .join('; ')
        : null,
  };
}

export async function syncToolHealthCounts(deps: RecordDeps) {
  const counts: Record<ToolHealthColour, number> = { unknown: 0, green: 0, amber: 0, red: 0 };
  for (const row of await listAllToolHealth(deps.db, deps.scope)) counts[row.state] += 1;
  await setToolHealthCounts(deps, counts);
}

export async function recordToolCall(
  deps: RecordDeps,
  record: ToolCallRecord,
  timeoutMs: number,
  source: 'probe' | 'investigation',
): Promise<HealthSnapshot | null> {
  const check = checkFromCall(record, timeoutMs);
  if (!check.countable) return null;

  const now = (deps.now ?? Date.now)();
  const existing = await getToolHealth(deps.db, deps.scope, record.tool_id);
  const previous: HealthSnapshot = existing
    ? {
        state: existing.state,
        consecutiveFailures: existing.consecutiveFailures,
        consecutivePasses: existing.consecutivePasses,
      }
    : INITIAL_HEALTH;
  const next = nextHealth(previous, check);

  await runAtomically(deps.db, [
    toolCheckInsert(deps.db, deps.scope, {
      id: newId(ID_PREFIXES.toolCheck, now),
      toolId: record.tool_id,
      toolVersionId: record.tool_version_id,
      checkedAt: now,
      ok: record.ok,
      latencyMs: record.latency_ms,
      drift: check.drift,
      error: record.error?.code ?? null,
      source,
    }),
    toolHealthUpsert(deps.db, deps.scope, {
      toolId: record.tool_id,
      state: next.state,
      latencyMs: record.latency_ms,
      lastCheckedAt: now,
      consecutiveFailures: next.consecutiveFailures,
      consecutivePasses: next.consecutivePasses,
      drift: check.drift,
      driftDetail: check.driftDetail,
      updatedAt: now,
    }),
  ]);
  await pruneToolChecks(deps.db, deps.scope, record.tool_id);
  await syncToolHealthCounts(deps);
  return next;
}
