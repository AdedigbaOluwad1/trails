export type HealthState = 'unknown' | 'green' | 'amber' | 'red';

export interface HealthSnapshot {
  state: HealthState;
  consecutiveFailures: number;
  consecutivePasses: number;
}

export interface CheckResult {
  ok: boolean;
  drift: boolean;
  slow: boolean;
}

export const FAILURES_TO_RED = 3;
export const PASSES_TO_GREEN = 3;

export const INITIAL_HEALTH: HealthSnapshot = {
  state: 'unknown',
  consecutiveFailures: 0,
  consecutivePasses: 0,
};

export function nextHealth(prev: HealthSnapshot, check: CheckResult): HealthSnapshot {
  if (!check.ok) {
    const failures = prev.consecutiveFailures + 1;
    return {
      state: failures >= FAILURES_TO_RED ? 'red' : prev.state,
      consecutiveFailures: failures,
      consecutivePasses: 0,
    };
  }

  const clean = !check.drift && !check.slow;
  const passes = clean ? prev.consecutivePasses + 1 : 0;
  const base = { consecutiveFailures: 0, consecutivePasses: passes };

  switch (prev.state) {
    case 'unknown':
      return { ...base, state: clean ? 'green' : 'amber' };
    case 'green':
      return { ...base, state: clean ? 'green' : 'amber' };
    case 'amber':
      return { ...base, state: clean && passes >= PASSES_TO_GREEN ? 'green' : 'amber' };
    case 'red':
      return { ...base, state: clean && passes >= PASSES_TO_GREEN ? 'green' : 'amber' };
  }
}
