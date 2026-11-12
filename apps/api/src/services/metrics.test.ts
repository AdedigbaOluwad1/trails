import { DEMO_SCOPE } from '../db/scope';
import { beforeEach, describe, expect, it } from 'vitest';
import { MS_PER_HOUR } from '@trails/shared';
import { appendEntry } from '../ledger/writer';
import { createTestDb } from '../test/db';
import { seedPackCases, seedInvestigation, type CaseSpec } from '../test/cases';
import { seedBase } from '../test/fixtures';
import { computeMetrics, percentile } from './metrics';

const HOUR = MS_PER_HOUR;
const NOW = 472_222 * HOUR + 30 * 60_000;

describe('percentile', () => {
  it('uses nearest rank and handles small inputs', () => {
    expect(percentile([], 0.5)).toBe(0);
    expect(percentile([7], 0.95)).toBe(7);
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2);
    expect(percentile([1, 2, 3, 4, 5, 6], 0.95)).toBe(6);
  });
});

describe('computeMetrics', () => {
  let db: ReturnType<typeof createTestDb>['db'];

  beforeEach(async () => {
    ({ db } = createTestDb());
    seedBase(db);
    const m = 60_000;
    const specs: Array<[CaseSpec['state'], CaseSpec['resolvedBy'], number, number | null, number]> =
      [
        ['resolved', 'agent', 50 * HOUR, 10 * m, 1000],
        ['resolved', 'agent', 50 * HOUR, 20 * m, 2000],
        ['resolved', 'analyst', 50 * HOUR, 90 * m, 3000],
        ['rejected', 'analyst', 50 * HOUR, 25 * 60 * m, 4000],
        ['awaiting_review', undefined, 6 * HOUR, 150 * m, 10_000],
        ['escalated', undefined, -HOUR, 180 * m, 20_000],
        ['queued', undefined, 30 * HOUR, null, 0],
        ['investigating', undefined, 72 * HOUR, null, 0],
      ];
    const ids = await seedPackCases(
      db,
      NOW,
      specs.map(([state, resolvedBy, due], index) => ({
        n: index + 1,
        state,
        resolvedBy,
        dueAt: NOW + due,
        createdAt: NOW - (index + 1) * HOUR,
      })),
    );
    for (const [index, [, , , finishedAgo, duration]] of specs.entries()) {
      if (finishedAgo === null) continue;
      const n = index + 1;
      await seedInvestigation(db, `inv_${n}`, ids[index]!, {
        status: 'completed',
        profile: n <= 4 ? 'hosted' : 'onprem',
        model: n <= 4 ? 'big' : 'small',
        startedAt: NOW - finishedAgo - duration,
        finishedAt: NOW - finishedAgo,
      });
    }
    await appendEntry(
      db,
      DEMO_SCOPE,
      {
        kind: 'analyst_action',
        caseId: ids[2],
        payload: { action: 'override', actor: 'a@b.c', to: 'reverse_debit', reason: 'confirmed' },
      },
      { now: () => NOW },
    );
  });

  it('counts cases by state with zeros for empty ones', async () => {
    const m = await computeMetrics(db, DEMO_SCOPE, NOW);
    expect(m.counts_by_status).toEqual({
      queued: 1,
      investigating: 1,
      awaiting_review: 1,
      resolved: 3,
      rejected: 1,
      escalated: 1,
      failed: 0,
    });
    expect(m.resolved_count).toBe(3);
  });

  it('computes the resolution, review and override rates', async () => {
    const m = await computeMetrics(db, DEMO_SCOPE, NOW);
    expect(m.auto_resolution_rate).toBeCloseTo(2 / 4);
    expect(m.review_rate).toBeCloseTo(4 / 6);
    expect(m.override_rate).toBeCloseTo(1 / 2);
  });

  it('computes average, p50 and p95 investigation time', async () => {
    const m = await computeMetrics(db, DEMO_SCOPE, NOW);
    expect(m.avg_investigation_ms).toBeCloseTo(40_000 / 6);
    expect(m.p50_investigation_ms).toBe(3000);
    expect(m.p95_investigation_ms).toBe(20_000);
  });

  it('counts open cases at risk and breached', async () => {
    const m = await computeMetrics(db, DEMO_SCOPE, NOW);
    expect(m.sla).toEqual({ at_risk: 1, breached: 1 });
  });

  it('buckets the last 24 hours of finished investigations', async () => {
    const m = await computeMetrics(db, DEMO_SCOPE, NOW);
    expect(m.throughput_by_hour).toHaveLength(24);
    const counts = Object.fromEntries(m.throughput_by_hour.map((h) => [h.hour, h.count]));
    expect(counts[23]).toBe(2);
    expect(counts[22]).toBe(1);
    expect(counts[21]).toBe(1);
    expect(counts[20]).toBe(1);
    expect(m.throughput_by_hour.reduce((sum, h) => sum + h.count, 0)).toBe(5);
  });

  it('groups by type, outcome and provider', async () => {
    const m = await computeMetrics(db, DEMO_SCOPE, NOW);
    expect(m.by_type).toEqual([{ type: 'Payment not credited', count: 8 }]);
    const outcomes = m.outcomes_by_type.find((o) => o.type === 'Payment not credited');
    expect(outcomes?.values).toMatchObject({ analyst: 1, review: 1, escalated: 1 });
    const hosted = m.provider_usage.find((p) => p.profile === 'hosted');
    expect(hosted).toMatchObject({ model: 'big', count: 4, avg_ms: 2500 });
    expect(m.provider_usage.find((p) => p.profile === 'onprem')?.count).toBe(2);
  });

  it('reports the oldest case waiting for review', async () => {
    const m = await computeMetrics(db, DEMO_SCOPE, NOW);
    expect(m.oldest_review_at).toBe(NOW - 6 * HOUR);
  });

  it('returns zeros on an empty database', async () => {
    const empty = createTestDb().db;
    const m = await computeMetrics(empty, DEMO_SCOPE, NOW);
    expect(m).toMatchObject({
      resolved_count: 0,
      auto_resolution_rate: 0,
      review_rate: 0,
      override_rate: 0,
      avg_investigation_ms: 0,
      p95_investigation_ms: 0,
      sla: { at_risk: 0, breached: 0 },
      by_type: [],
      provider_usage: [],
      oldest_review_at: null,
    });
  });
});
