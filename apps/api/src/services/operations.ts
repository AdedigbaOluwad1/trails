export interface OperationsCase {
  id: string;
  status: string;
  createdAt: number;
  slaDueAt: number;
  resolvedAt: number | null;
  resolvedBy: string | null;
}

export interface OperationsAction {
  caseId: string;
  action: string;
  createdAt: number;
}

export interface Share {
  value: number | null;
  part: number;
  whole: number;
}

export const SMALL_SAMPLE = 10;

const HOUR = 3_600_000;
const LAGOS_OFFSET = HOUR;
const DAY = 24 * HOUR;
const CLOSED = new Set(['resolved', 'rejected']);

function share(part: number, whole: number): Share {
  return { value: whole === 0 ? null : part / whole, part, whole };
}

export function endOfLagosDay(now: number): number {
  const local = now + LAGOS_OFFSET;
  return Math.floor(local / DAY) * DAY + DAY - LAGOS_OFFSET;
}

export function buildOperations(
  cases: readonly OperationsCase[],
  actions: readonly OperationsAction[],
  now: number,
  since: number,
) {
  const open = cases.filter((c) => !CLOSED.has(c.status));
  const age = (c: OperationsCase) => now - c.createdAt;
  const backlog = {
    total: open.length,
    under_1h: open.filter((c) => age(c) < HOUR).length,
    from_1h_to_24h: open.filter((c) => age(c) >= HOUR && age(c) < DAY).length,
    from_1d_to_3d: open.filter((c) => age(c) >= DAY && age(c) < 3 * DAY).length,
    over_3d: open.filter((c) => age(c) >= 3 * DAY).length,
  };

  const endOfToday = endOfLagosDay(now);
  const resolved = cases.filter(
    (c) =>
      CLOSED.has(c.status) && c.resolvedAt !== null && c.resolvedAt >= since && c.resolvedAt <= now,
  );
  const deadlines = {
    overdue_open: open.filter((c) => c.slaDueAt < now).length,
    due_later_today: open.filter((c) => c.slaDueAt >= now && c.slaDueAt < endOfToday).length,
    resolved_late: share(
      resolved.filter((c) => (c.resolvedAt ?? 0) > c.slaDueAt).length,
      resolved.length,
    ),
  };

  const escalated = new Set(actions.filter((a) => a.action === 'escalate').map((a) => a.caseId));
  const withoutEscalation = share(
    resolved.filter((c) => !escalated.has(c.id)).length,
    resolved.length,
  );

  const autoResolved = resolved.filter((c) => c.resolvedBy === 'agent');
  const overturned = autoResolved.filter((c) =>
    actions.some(
      (a) => a.caseId === c.id && a.action === 'override' && a.createdAt >= (c.resolvedAt ?? 0),
    ),
  );

  return {
    backlog,
    deadlines,
    resolved_without_escalation: withoutEscalation,
    auto_resolved_overturned: share(overturned.length, autoResolved.length),
    small_sample_below: SMALL_SAMPLE,
  };
}
