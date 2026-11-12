import { describe, expect, it } from 'vitest';
import { evaluateSafety, type SafetyInput } from './safety';

const base: SafetyInput = {
  workspace: {
    status: 'active',
    shadowMode: false,
    killSwitch: false,
    autoExecuteEnabled: true,
    dailyAmountCapMinor: 1_000_000,
    dailyActionLimit: 5,
  },
  disposition: 'auto_resolve',
  evidenceValid: true,
  requiredToolRed: false,
  requiresApproval: false,
  amountMinor: 200_000,
  maxAmountMinor: 500_000,
  usedToday: { count: 0, total: 0 },
};

const run = (patch: Partial<SafetyInput> = {}, workspace: Partial<SafetyInput['workspace']> = {}) =>
  evaluateSafety({ ...base, ...patch, workspace: { ...base.workspace, ...workspace } });

describe('action safety', () => {
  it('lets a clean action run on its own', () => {
    expect(run()).toEqual({ mode: 'auto', reasons: [] });
  });

  it('writes the payload and sends nothing in shadow mode', () => {
    expect(run({}, { shadowMode: true }).mode).toBe('shadow');
  });

  it('holds every action for a person while the kill switch is on', () => {
    const verdict = run({}, { killSwitch: true });
    expect(verdict.mode).toBe('approval');
    expect(verdict.reasons).toContain('kill_switch');
  });

  it('blocks a suspended workspace', () => {
    expect(run({}, { status: 'suspended' }).mode).toBe('blocked');
  });

  it.each([
    ['auto execution off', {}, { autoExecuteEnabled: false }, 'auto_execute_off'],
    ['a review disposition', { disposition: 'needs_review' as const }, {}, 'policy_needs_review'],
    ['invalid evidence', { evidenceValid: false }, {}, 'evidence_invalid'],
    ['a red required tool', { requiredToolRed: true }, {}, 'required_tool_red'],
    ['an action that asks for approval', { requiresApproval: true }, {}, 'requires_approval'],
    ['an amount above the action cap', { amountMinor: 600_000 }, {}, 'above_action_cap'],
    ['the daily count limit', { usedToday: { count: 5, total: 0 } }, {}, 'daily_count_limit'],
    ['the daily amount cap', { usedToday: { count: 1, total: 900_000 } }, {}, 'daily_amount_cap'],
  ])('forces approval for %s', (_name, patch, workspace, reason) => {
    const verdict = run(patch, workspace);
    expect(verdict.mode).toBe('approval');
    expect(verdict.reasons).toContain(reason);
  });

  it('compares the converted base amount, not the foreign amount, to the caps', () => {
    expect(run({ amountMinor: 300, amountBaseMinor: 450_000 })).toEqual({
      mode: 'auto',
      reasons: [],
    });
    const above = run({ amountMinor: 300, amountBaseMinor: 600_000 });
    expect(above.reasons).toEqual(['above_action_cap']);
    const daily = run({
      amountMinor: 300,
      amountBaseMinor: 200_000,
      usedToday: { count: 1, total: 900_000 },
    });
    expect(daily.reasons).toEqual(['daily_amount_cap']);
  });

  it('holds an action whose amount cannot be converted for a person', () => {
    const verdict = run({ amountMinor: 300, amountBaseMinor: null });
    expect(verdict.mode).toBe('approval');
    expect(verdict.reasons).toEqual(['fx_rate_missing']);
    expect(run({ amountMinor: null, amountBaseMinor: null }).mode).toBe('auto');
  });
});
