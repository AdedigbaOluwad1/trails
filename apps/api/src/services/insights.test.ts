import { describe, expect, it } from 'vitest';
import { MS_PER_HOUR } from '@trails/shared';
import {
  LOCAL_OFFSET_MS,
  MS_PER_DAY,
  buildArrivals,
  buildKpis,
  buildOverviewTrends,
  buildTypePerformance,
  closedAt,
  dayWindows,
  localDayStart,
  median,
  openAt,
  percent,
  recommendationOf,
  type ActionRow,
  type CaseRow,
} from './insights';

const DAY = MS_PER_DAY;
const HOUR = MS_PER_HOUR;
const TODAY = localDayStart(1_700_000_000_000 + 5 * HOUR);
const NOW = TODAY + 14 * HOUR;

function row(overrides: Partial<CaseRow> = {}): CaseRow {
  return {
    id: 'dsp',
    status: 'resolved',
    classifiedType: 'failed_transfer_debit',
    amountMinor: 100_000,
    slaDueAt: NOW + 48 * HOUR,
    createdAt: NOW - 3 * HOUR,
    updatedAt: NOW - HOUR,
    resolvedAt: NOW - HOUR,
    resolvedBy: 'agent',
    ...overrides,
  };
}

describe('small helpers', () => {
  it('computes percent and median', () => {
    expect(percent(1, 0)).toBe(0);
    expect(percent(1, 4)).toBe(25);
    expect(median([])).toBe(0);
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });

  it('maps outcomes and actions to a recommendation', () => {
    expect(recommendationOf('auto_resolve', null)).toBe('approve');
    expect(recommendationOf('reject', null)).toBe('reject');
    expect(recommendationOf('escalate', 'reverse_debit')).toBe('escalate');
    expect(recommendationOf(null, 'reverse_debit')).toBe('approve');
    expect(recommendationOf(null, 'none')).toBe('reject');
    expect(recommendationOf(null, 'manual_review')).toBe('escalate');
    expect(recommendationOf(null, null)).toBe('escalate');
  });

  it('starts days at local midnight', () => {
    const start = localDayStart(NOW);
    expect((start + LOCAL_OFFSET_MS) % DAY).toBe(0);
    expect(NOW - start).toBeLessThan(DAY);
    const windows = dayWindows(NOW, 7);
    expect(windows).toHaveLength(7);
    expect(windows[6]?.start).toBe(start);
    expect(windows[0]?.start).toBe(start - 6 * DAY);
  });

  it('treats failed and rejected cases as closed when resolved_at is missing', () => {
    expect(closedAt(row({ resolvedAt: null, status: 'failed', updatedAt: 42 }))).toBe(42);
    expect(closedAt(row({ resolvedAt: null, status: 'awaiting_review' }))).toBeNull();
    expect(openAt(row({ resolvedAt: null, status: 'awaiting_review' }), NOW)).toBe(true);
    expect(openAt(row({ createdAt: NOW + 1 }), NOW)).toBe(false);
  });
});

describe('buildOverviewTrends', () => {
  it('counts cases waiting on a person at the end of each day', () => {
    const cases = [
      row({
        id: 'a',
        status: 'awaiting_review',
        resolvedAt: null,
        resolvedBy: null,
        createdAt: TODAY - 2 * DAY + HOUR,
      }),
      row({
        id: 'b',
        status: 'escalated',
        resolvedAt: null,
        resolvedBy: null,
        createdAt: TODAY - 6 * DAY + HOUR,
      }),
      row({
        id: 'c',
        status: 'queued',
        resolvedAt: null,
        resolvedBy: null,
        createdAt: TODAY + HOUR,
      }),
    ];
    const trends = buildOverviewTrends(cases, NOW);
    expect(trends.awaiting).toHaveLength(7);
    expect(trends.awaiting[0]).toBe(1);
    expect(trends.awaiting[6]).toBe(2);
    expect(trends.atRisk).toHaveLength(7);
  });

  it('computes the auto-resolved share and the change since yesterday', () => {
    const cases = [
      row({ id: 'a', resolvedAt: TODAY + HOUR, resolvedBy: 'agent' }),
      row({ id: 'b', resolvedAt: TODAY + 2 * HOUR, resolvedBy: 'agent' }),
      row({ id: 'c', resolvedAt: TODAY + 3 * HOUR, resolvedBy: 'analyst' }),
      row({ id: 'd', resolvedAt: TODAY - DAY + HOUR, resolvedBy: 'analyst' }),
      row({ id: 'e', resolvedAt: TODAY - DAY + 2 * HOUR, resolvedBy: 'agent' }),
    ];
    const trends = buildOverviewTrends(cases, NOW);
    expect(trends.autoResolvedPercent).toBeCloseTo(60);
    expect(trends.autoResolvedDelta).toBeCloseTo(66.666 - 50, 1);
    expect(trends.autoResolved).toHaveLength(7);
    expect(trends.autoResolved[6]).toBeCloseTo(66.666, 1);
  });

  it('returns no delta when a day has no decisions', () => {
    const trends = buildOverviewTrends([row({ resolvedAt: TODAY + HOUR })], NOW);
    expect(trends.autoResolvedDelta).toBeNull();
  });
});

describe('buildKpis', () => {
  const cases = [
    row({
      id: 'a',
      createdAt: TODAY - 2 * HOUR,
      resolvedAt: TODAY + HOUR,
      resolvedBy: 'agent',
      slaDueAt: TODAY + 60 * HOUR,
    }),
    row({
      id: 'b',
      createdAt: TODAY - 5 * HOUR,
      resolvedAt: TODAY + 2 * HOUR,
      resolvedBy: 'analyst',
      slaDueAt: TODAY + HOUR,
    }),
    row({
      id: 'c',
      createdAt: TODAY - 3 * HOUR,
      resolvedAt: TODAY + 3 * HOUR,
      resolvedBy: 'agent',
      slaDueAt: TODAY + 40 * HOUR,
    }),
    row({
      id: 'd',
      createdAt: TODAY - 3 * HOUR,
      resolvedAt: TODAY - 12 * DAY,
      resolvedBy: 'analyst',
    }),
  ];
  const actions: ActionRow[] = [
    { action: 'approve', classifiedType: 'failed_transfer_debit', createdAt: TODAY + HOUR },
    { action: 'approve', classifiedType: 'failed_transfer_debit', createdAt: TODAY + 2 * HOUR },
    { action: 'override', classifiedType: 'failed_transfer_debit', createdAt: TODAY + 3 * HOUR },
    { action: 'escalate', classifiedType: 'failed_transfer_debit', createdAt: TODAY + 3 * HOUR },
  ];

  it('returns four series of the requested length', () => {
    const kpis = buildKpis(cases, actions, NOW, 30);
    expect(kpis.map((kpi) => kpi.key)).toEqual([
      'auto_resolved',
      'analyst_agreed',
      'median_resolution',
      'within_window',
    ]);
    for (const kpi of kpis) expect(kpi.trend).toHaveLength(30);
  });

  it('computes each indicator from the window', () => {
    const [auto, agreed, median, within] = buildKpis(cases, actions, NOW, 7);
    expect(auto?.value).toBeCloseTo(66.67, 1);
    expect(agreed?.value).toBeCloseTo(66.67, 1);
    expect(median?.unit).toBe('hours');
    expect(median?.value).toBe(6);
    expect(within?.value).toBeCloseTo(66.67, 1);
    const [wide] = buildKpis(cases, actions, NOW, 30);
    expect(wide?.value).toBe(50);
  });

  it('compares with the previous period only when it has data', () => {
    const [auto, agreed] = buildKpis(cases, actions, NOW, 7);
    expect(auto?.previous).toBe(0);
    expect(auto?.delta).toBeCloseTo(66.67, 1);
    expect(agreed?.previous).toBeNull();
    expect(agreed?.delta).toBeNull();
    const [wide] = buildKpis(cases, actions, NOW, 30);
    expect(wide?.previous).toBeNull();
    expect(wide?.delta).toBeNull();
  });

  it('switches the resolution time to hours when it is long', () => {
    const slow = [
      row({ createdAt: TODAY - 30 * HOUR, resolvedAt: TODAY + HOUR, resolvedBy: 'analyst' }),
    ];
    const kpi = buildKpis(slow, [], NOW, 7).find((item) => item.key === 'median_resolution');
    expect(kpi?.unit).toBe('hours');
    expect(kpi?.value).toBeCloseTo(31);
  });
});

describe('buildArrivals', () => {
  it('buckets cases by local weekday and hour', () => {
    const monday = Date.UTC(2026, 0, 5, 8, 30) - LOCAL_OFFSET_MS;
    const grid = buildArrivals(
      [
        row({ createdAt: monday }),
        row({ createdAt: monday + 10 * 60_000 }),
        row({ createdAt: monday - 40 * DAY }),
      ],
      monday - DAY,
    );
    expect(grid).toHaveLength(7);
    expect(grid[0]).toHaveLength(24);
    expect(grid[0]?.[8]).toBe(2);
    expect(grid.flat().reduce((a, b) => a + b, 0)).toBe(2);
  });
});

describe('buildTypePerformance', () => {
  it('summarises each classified type and orders by volume', () => {
    const cases = [
      row({ id: 'a', classifiedType: 'failed_transfer_debit', resolvedBy: 'agent' }),
      row({ id: 'b', classifiedType: 'failed_transfer_debit', resolvedBy: 'analyst' }),
      row({ id: 'c', classifiedType: 'duplicate_charge', resolvedBy: 'agent' }),
      row({ id: 'd', classifiedType: null }),
    ];
    const actions: ActionRow[] = [
      { action: 'approve', classifiedType: 'failed_transfer_debit', createdAt: NOW },
      { action: 'override', classifiedType: 'failed_transfer_debit', createdAt: NOW },
    ];
    const types = buildTypePerformance(cases, actions, NOW - 5 * DAY, NOW);
    expect(types.map((item) => item.type)).toEqual(['failed_transfer_debit', 'duplicate_charge']);
    expect(types[0]).toMatchObject({ cases: 2, autoResolvedPercent: 50, agreementPercent: 50 });
    expect(types[1]?.agreementPercent).toBeNull();
    expect(types[1]?.medianMinutes).toBe(120);
  });
});
