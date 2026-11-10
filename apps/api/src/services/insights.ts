import {
  MS_PER_HOUR,
  SLA_AT_RISK_HOURS,
  type AgentOutcome,
  type AnalystAction,
  type ClassifiedType,
  type DisputeStatus,
  type Resolver,
} from '@trails/shared';

export const MS_PER_DAY = 24 * MS_PER_HOUR;
export const LOCAL_OFFSET_MS = MS_PER_HOUR;
export const OVERVIEW_DAYS = 7;
export const MINUTE_MS = 60_000;
export const HOURS_SWITCH_MINUTES = 120;

const TERMINAL: ReadonlySet<DisputeStatus> = new Set(['resolved', 'rejected', 'failed']);
const DECIDED: ReadonlySet<DisputeStatus> = new Set(['resolved', 'rejected']);
const TRANSIENT: ReadonlySet<DisputeStatus> = new Set(['queued', 'investigating']);

export interface CaseRow {
  id: string;
  status: DisputeStatus;
  classifiedType: ClassifiedType | null;
  amountMinor: number;
  slaDueAt: number;
  createdAt: number;
  updatedAt: number;
  resolvedAt: number | null;
  resolvedBy: Resolver | null;
}

export interface ActionRow {
  action: AnalystAction;
  classifiedType: ClassifiedType | null;
  createdAt: number;
}

export type Recommendation = 'approve' | 'escalate' | 'reject';

export function recommendationOf(
  outcome: AgentOutcome | null,
  recommendedAction: string | null,
): Recommendation {
  if (outcome === 'auto_resolve') return 'approve';
  if (outcome === 'reject') return 'reject';
  if (outcome === 'escalate') return 'escalate';
  if (recommendedAction === 'none') return 'reject';
  if (recommendedAction === 'reverse_debit' || recommendedAction === 'refund_duplicate') {
    return 'approve';
  }
  return 'escalate';
}

export function percent(part: number, whole: number) {
  return whole === 0 ? 0 : (part / whole) * 100;
}

export function median(values: readonly number[]) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] as number;
  return ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
}

export function localDayStart(timestamp: number) {
  return Math.floor((timestamp + LOCAL_OFFSET_MS) / MS_PER_DAY) * MS_PER_DAY - LOCAL_OFFSET_MS;
}

export interface DayWindow {
  start: number;
  end: number;
}

export function dayWindows(now: number, days: number): DayWindow[] {
  const today = localDayStart(now);
  return Array.from({ length: days }, (_, index) => {
    const start = today - (days - 1 - index) * MS_PER_DAY;
    return { start, end: start + MS_PER_DAY };
  });
}

export function closedAt(row: CaseRow) {
  if (row.resolvedAt !== null) return row.resolvedAt;
  return TERMINAL.has(row.status) ? row.updatedAt : null;
}

export function openAt(row: CaseRow, moment: number) {
  if (row.createdAt > moment) return false;
  const closed = closedAt(row);
  return closed === null || closed > moment;
}

export function waitingOnPersonAt(row: CaseRow, moment: number) {
  return !TRANSIENT.has(row.status) && openAt(row, moment);
}

function decidedIn(rows: readonly CaseRow[], start: number, end: number) {
  return rows.filter(
    (row) =>
      DECIDED.has(row.status) &&
      row.resolvedBy !== null &&
      row.resolvedAt !== null &&
      row.resolvedAt >= start &&
      row.resolvedAt < end,
  );
}

function autoShare(rows: readonly CaseRow[], start: number, end: number) {
  const decided = decidedIn(rows, start, end);
  return {
    value: percent(decided.filter((row) => row.resolvedBy === 'agent').length, decided.length),
    count: decided.length,
  };
}

function carryForward(values: readonly (number | null)[], seed: number) {
  let last = seed;
  return values.map((value) => {
    if (value !== null) last = value;
    return last;
  });
}

export function buildOverviewTrends(cases: readonly CaseRow[], now: number) {
  const windows = dayWindows(now, OVERVIEW_DAYS);
  const awaiting = windows.map(({ end }) => {
    const moment = Math.min(end, now);
    return cases.filter((row) => waitingOnPersonAt(row, moment)).length;
  });
  const atRisk = windows.map(({ end }) => {
    const moment = Math.min(end, now);
    const horizon = moment + SLA_AT_RISK_HOURS * MS_PER_HOUR;
    return cases.filter((row) => waitingOnPersonAt(row, moment) && row.slaDueAt <= horizon).length;
  });
  const shares = windows.map(({ start, end }) => autoShare(cases, start, end));
  const autoSeries = carryForward(
    shares.map((share) => (share.count === 0 ? null : share.value)),
    0,
  );

  const first = windows[0] as DayWindow;
  const last = windows[windows.length - 1] as DayWindow;
  const weekly = autoShare(cases, first.start, last.end);
  const today = shares[shares.length - 1];
  const yesterday = shares[shares.length - 2];
  const delta =
    today && yesterday && today.count > 0 && yesterday.count > 0
      ? today.value - yesterday.value
      : null;

  return {
    awaiting,
    atRisk,
    autoResolved: autoSeries,
    autoResolvedPercent: weekly.value,
    autoResolvedDelta: delta,
  };
}

export type KpiKey = 'auto_resolved' | 'analyst_agreed' | 'median_resolution' | 'within_window';
export type KpiUnit = 'percent' | 'minutes' | 'hours';

export interface KpiResult {
  key: KpiKey;
  unit: KpiUnit;
  value: number;
  previous: number | null;
  delta: number | null;
  trend: number[];
}

function agreement(actions: readonly ActionRow[], start: number, end: number) {
  const inRange = actions.filter((row) => row.createdAt >= start && row.createdAt < end);
  const approved = inRange.filter((row) => row.action === 'approve').length;
  const overridden = inRange.filter((row) => row.action === 'override').length;
  return { value: percent(approved, approved + overridden), count: approved + overridden };
}

function resolutionMinutes(rows: readonly CaseRow[], start: number, end: number) {
  return decidedIn(rows, start, end).map(
    (row) => ((row.resolvedAt as number) - row.createdAt) / MINUTE_MS,
  );
}

function withinWindowShare(rows: readonly CaseRow[], start: number, end: number) {
  const decided = decidedIn(rows, start, end);
  const inside = decided.filter((row) => (row.resolvedAt as number) <= row.slaDueAt).length;
  return { value: percent(inside, decided.length), count: decided.length };
}

export function buildKpis(
  cases: readonly CaseRow[],
  actions: readonly ActionRow[],
  now: number,
  days: number,
): KpiResult[] {
  const windows = dayWindows(now, days);
  const first = windows[0] as DayWindow;
  const last = windows[windows.length - 1] as DayWindow;
  const spanStart = first.start;
  const spanEnd = last.end;
  const previousStart = spanStart - days * MS_PER_DAY;

  const overallMedian = median(resolutionMinutes(cases, spanStart, spanEnd));
  const unit: KpiUnit = overallMedian >= HOURS_SWITCH_MINUTES ? 'hours' : 'minutes';
  const scale = unit === 'hours' ? 60 : 1;

  const delta = (current: number, before: number, hasBefore: boolean) =>
    hasBefore ? current - before : null;

  const autoNow = autoShare(cases, spanStart, spanEnd);
  const autoPrev = autoShare(cases, previousStart, spanStart);
  const agreeNow = agreement(actions, spanStart, spanEnd);
  const agreePrev = agreement(actions, previousStart, spanStart);
  const withinNow = withinWindowShare(cases, spanStart, spanEnd);
  const withinPrev = withinWindowShare(cases, previousStart, spanStart);
  const medianPrev = median(resolutionMinutes(cases, previousStart, spanStart)) / scale;
  const medianNow = overallMedian / scale;
  const medianPrevCount = resolutionMinutes(cases, previousStart, spanStart).length;

  const daily = <T extends { value: number; count: number }>(pick: (w: DayWindow) => T) =>
    carryForward(
      windows.map((w) => {
        const result = pick(w);
        return result.count === 0 ? null : result.value;
      }),
      0,
    );

  return [
    {
      key: 'auto_resolved',
      unit: 'percent',
      value: autoNow.value,
      previous: autoPrev.count === 0 ? null : autoPrev.value,
      delta: delta(autoNow.value, autoPrev.value, autoPrev.count > 0 && autoNow.count > 0),
      trend: daily((w) => autoShare(cases, w.start, w.end)),
    },
    {
      key: 'analyst_agreed',
      unit: 'percent',
      value: agreeNow.value,
      previous: agreePrev.count === 0 ? null : agreePrev.value,
      delta: delta(agreeNow.value, agreePrev.value, agreePrev.count > 0 && agreeNow.count > 0),
      trend: daily((w) => agreement(actions, w.start, w.end)),
    },
    {
      key: 'median_resolution',
      unit,
      value: medianNow,
      previous: medianPrevCount === 0 ? null : medianPrev,
      delta: delta(medianNow, medianPrev, medianPrevCount > 0 && overallMedian > 0),
      trend: carryForward(
        windows.map((w) => {
          const values = resolutionMinutes(cases, w.start, w.end);
          return values.length === 0 ? null : median(values) / scale;
        }),
        0,
      ),
    },
    {
      key: 'within_window',
      unit: 'percent',
      value: withinNow.value,
      previous: withinPrev.count === 0 ? null : withinPrev.value,
      delta: delta(withinNow.value, withinPrev.value, withinPrev.count > 0 && withinNow.count > 0),
      trend: daily((w) => withinWindowShare(cases, w.start, w.end)),
    },
  ];
}

export function buildArrivals(cases: readonly CaseRow[], since: number) {
  const grid = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  for (const row of cases) {
    if (row.createdAt < since) continue;
    const local = new Date(row.createdAt + LOCAL_OFFSET_MS);
    const weekday = (local.getUTCDay() + 6) % 7;
    const hour = local.getUTCHours();
    const line = grid[weekday] as number[];
    line[hour] = (line[hour] ?? 0) + 1;
  }
  return grid;
}

export interface TypePerformance {
  type: ClassifiedType;
  cases: number;
  autoResolvedPercent: number;
  agreementPercent: number | null;
  medianMinutes: number;
}

export function buildTypePerformance(
  cases: readonly CaseRow[],
  actions: readonly ActionRow[],
  since: number,
  now: number,
): TypePerformance[] {
  const byType = new Map<ClassifiedType, CaseRow[]>();
  for (const row of cases) {
    if (!row.classifiedType || row.createdAt < since) continue;
    const list = byType.get(row.classifiedType) ?? [];
    list.push(row);
    byType.set(row.classifiedType, list);
  }
  const end = now + 1;
  return [...byType]
    .map(([type, rows]) => {
      const decided = decidedIn(rows, 0, end);
      const typeActions = actions.filter((row) => row.classifiedType === type);
      const approved = typeActions.filter((row) => row.action === 'approve').length;
      const overridden = typeActions.filter((row) => row.action === 'override').length;
      return {
        type,
        cases: rows.length,
        autoResolvedPercent: Math.round(
          percent(decided.filter((row) => row.resolvedBy === 'agent').length, decided.length),
        ),
        agreementPercent:
          approved + overridden === 0 ? null : Math.round(percent(approved, approved + overridden)),
        medianMinutes: Math.round(median(resolutionMinutes(rows, 0, end))),
      };
    })
    .sort((a, b) => b.cases - a.cases);
}
