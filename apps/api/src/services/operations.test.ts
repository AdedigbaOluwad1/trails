import { describe, expect, it } from 'vitest';
import { buildOperations, endOfLagosDay, type OperationsCase } from './operations';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 10, 19, 10);
const SINCE = NOW - 30 * 24 * HOUR;

const c = (over: Partial<OperationsCase> & { id: string }): OperationsCase => ({
  status: 'awaiting_review',
  createdAt: NOW - HOUR / 2,
  slaDueAt: NOW + 48 * HOUR,
  resolvedAt: null,
  resolvedBy: null,
  ...over,
});

describe('operations metrics', () => {
  it('ends the day at midnight in Lagos', () => {
    expect(endOfLagosDay(NOW)).toBe(Date.UTC(2026, 10, 19, 23));
  });

  it('buckets open cases by age and ignores closed ones', () => {
    const ops = buildOperations(
      [
        c({ id: 'a' }),
        c({ id: 'b', createdAt: NOW - 5 * HOUR }),
        c({ id: 'c', createdAt: NOW - 30 * HOUR, status: 'escalated' }),
        c({ id: 'd', createdAt: NOW - 100 * HOUR, status: 'failed' }),
        c({ id: 'e', status: 'resolved', resolvedAt: NOW - HOUR }),
      ],
      [],
      NOW,
      SINCE,
    );
    expect(ops.backlog).toEqual({
      total: 4,
      under_1h: 1,
      from_1h_to_24h: 1,
      from_1d_to_3d: 1,
      over_3d: 1,
    });
  });

  it('counts overdue cases, cases due later today and late resolutions', () => {
    const ops = buildOperations(
      [
        c({ id: 'late-open', slaDueAt: NOW - HOUR }),
        c({ id: 'today', slaDueAt: NOW + 5 * HOUR }),
        c({ id: 'tomorrow', slaDueAt: NOW + 20 * HOUR }),
        c({
          id: 'late-done',
          status: 'resolved',
          slaDueAt: NOW - 3 * HOUR,
          resolvedAt: NOW - HOUR,
        }),
        c({ id: 'on-time', status: 'resolved', slaDueAt: NOW, resolvedAt: NOW - HOUR }),
      ],
      [],
      NOW,
      SINCE,
    );
    expect(ops.deadlines).toEqual({
      overdue_open: 1,
      due_later_today: 1,
      resolved_late: { value: 0.5, part: 1, whole: 2 },
    });
  });

  it('measures escalations and auto-resolutions an analyst overturned', () => {
    const resolved = (id: string, by: string) =>
      c({ id, status: 'resolved', resolvedAt: NOW - 2 * HOUR, resolvedBy: by });
    const ops = buildOperations(
      [
        resolved('a', 'agent'),
        resolved('b', 'agent'),
        resolved('c', 'analyst'),
        resolved('d', 'agent'),
      ],
      [
        { caseId: 'c', action: 'escalate', createdAt: NOW - 3 * HOUR },
        { caseId: 'a', action: 'override', createdAt: NOW - HOUR },
        { caseId: 'b', action: 'override', createdAt: NOW - 5 * HOUR },
      ],
      NOW,
      SINCE,
    );
    expect(ops.resolved_without_escalation).toEqual({ value: 0.75, part: 3, whole: 4 });
    expect(ops.auto_resolved_overturned).toEqual({ value: 1 / 3, part: 1, whole: 3 });
  });

  it('gives no share at all when there is nothing to divide by', () => {
    const ops = buildOperations([], [], NOW, SINCE);
    expect(ops.resolved_without_escalation).toEqual({ value: null, part: 0, whole: 0 });
    expect(ops.auto_resolved_overturned.value).toBeNull();
    expect(ops.backlog.total).toBe(0);
  });
});
