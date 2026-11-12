import type { PolicyDisposition } from '@trails/shared';

export interface SafetyWorkspace {
  status: string;
  shadowMode: boolean;
  killSwitch: boolean;
  autoExecuteEnabled: boolean;
  dailyAmountCapMinor: number | null;
  dailyActionLimit: number | null;
}

export interface SafetyInput {
  workspace: SafetyWorkspace;
  disposition: PolicyDisposition;
  evidenceValid: boolean;
  requiredToolRed: boolean;
  requiresApproval: boolean;
  amountMinor: number | null;
  amountBaseMinor?: number | null;
  maxAmountMinor: number | null;
  usedToday: { count: number; total: number };
}

export type SafetyVerdict =
  | { mode: 'blocked'; reasons: string[] }
  | { mode: 'shadow'; reasons: string[] }
  | { mode: 'approval'; reasons: string[] }
  | { mode: 'auto'; reasons: string[] };

export function evaluateSafety(input: SafetyInput): SafetyVerdict {
  const { workspace } = input;
  if (workspace.status !== 'active') return { mode: 'blocked', reasons: ['workspace_suspended'] };
  if (workspace.shadowMode) return { mode: 'shadow', reasons: ['shadow_mode'] };

  const reasons: string[] = [];
  if (workspace.killSwitch) reasons.push('kill_switch');
  if (!workspace.autoExecuteEnabled) reasons.push('auto_execute_off');
  if (input.disposition !== 'auto_resolve') reasons.push('policy_needs_review');
  if (!input.evidenceValid) reasons.push('evidence_invalid');
  if (input.requiredToolRed) reasons.push('required_tool_red');
  if (input.requiresApproval) reasons.push('requires_approval');

  const base = input.amountBaseMinor === undefined ? input.amountMinor : input.amountBaseMinor;
  if (input.amountMinor !== null && base === null) reasons.push('fx_rate_missing');
  const amount = base ?? 0;
  if (input.maxAmountMinor !== null && amount > input.maxAmountMinor) {
    reasons.push('above_action_cap');
  }
  const { dailyActionLimit, dailyAmountCapMinor } = workspace;
  if (dailyActionLimit !== null && input.usedToday.count + 1 > dailyActionLimit) {
    reasons.push('daily_count_limit');
  }
  if (dailyAmountCapMinor !== null && input.usedToday.total + amount > dailyAmountCapMinor) {
    reasons.push('daily_amount_cap');
  }
  return reasons.length === 0 ? { mode: 'auto', reasons } : { mode: 'approval', reasons };
}
