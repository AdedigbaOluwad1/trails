import { DEMO_SCOPE } from '../db/scope';
import { beforeEach, describe, expect, it } from 'vitest';
import { MS_PER_HOUR } from '@trails/shared';
import { analystActions } from '../db/schema';
import { createTestDb } from '../test/db';
import { addDispute, addInvestigation, addTransaction, seedBase } from '../test/fixtures';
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

  function dispute(
    n: number,
    overrides: Parameters<typeof addDispute>[3],
    inv?: { finishedAgo: number; duration: number },
  ) {
    addTransaction(db, `txn_${n}`);
    addDispute(db, `dsp_${n}`, `txn_${n}`, { createdAt: NOW - n * HOUR, ...overrides });
    if (inv) {
      addInvestigation(db, `inv_${n}`, `dsp_${n}`, {
        status: 'completed',
        profile: n <= 4 ? 'hosted' : 'onprem',
        model: n <= 4 ? 'big' : 'small',
        startedAt: NOW - inv.finishedAgo - inv.duration,
        finishedAt: NOW - inv.finishedAgo,
      });
    }
  }

  beforeEach(() => {
    ({ db } = createTestDb());
    seedBase(db);
    const m = 60_000;
    dispute(
      1,
      {
        status: 'resolved',
        resolvedBy: 'agent',
        classifiedType: 'duplicate_charge',
        slaDueAt: NOW + 50 * HOUR,
      },
      { finishedAgo: 10 * m, duration: 1000 },
    );
    dispute(
      2,
      {
        status: 'resolved',
        resolvedBy: 'agent',
        classifiedType: 'failed_transfer_debit',
        slaDueAt: NOW + 50 * HOUR,
      },
      { finishedAgo: 20 * m, duration: 2000 },
    );
    dispute(
      3,
      {
        status: 'resolved',
        resolvedBy: 'analyst',
        classifiedType: 'unauthorised_payment',
        slaDueAt: NOW + 50 * HOUR,
      },
      { finishedAgo: 90 * m, duration: 3000 },
    );
    dispute(
      4,
      {
        status: 'rejected',
        resolvedBy: 'analyst',
        classifiedType: 'legitimate_transaction',
        slaDueAt: NOW + 50 * HOUR,
      },
      { finishedAgo: 25 * 60 * m, duration: 4000 },
    );
    dispute(
      5,
      {
        status: 'awaiting_review',
        classifiedType: 'unauthorised_payment',
        slaDueAt: NOW + 6 * HOUR,
      },
      { finishedAgo: 150 * m, duration: 10_000 },
    );
    dispute(
      6,
      { status: 'escalated', classifiedType: 'merchant_non_delivery', slaDueAt: NOW - HOUR },
      { finishedAgo: 180 * m, duration: 20_000 },
    );
    dispute(7, { status: 'queued', slaDueAt: NOW + 30 * HOUR });
    dispute(8, { status: 'investigating', slaDueAt: NOW + 72 * HOUR });
    db.insert(analystActions)
      .values({
        id: 'act_1',
        disputeId: 'dsp_3',
        actorEmail: 'a@b.c',
        action: 'override',
        overrideAction: 'reverse_debit',
        reason: 'customer confirmed',
        createdAt: NOW,
      })
      .run();
  });

  it('counts disputes by status with zeros for empty ones', async () => {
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

  it('counts open disputes at risk and breached', async () => {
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
    expect(m.by_type).toHaveLength(5);
    expect(m.by_type).toContainEqual({ type: 'unauthorised_payment', count: 2 });
    const unauthorised = m.outcomes_by_type.find((o) => o.type === 'unauthorised_payment');
    expect(unauthorised?.values).toEqual({ analyst: 1, review: 1 });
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
