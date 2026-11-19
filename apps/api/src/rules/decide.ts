import type { EvidenceCheck } from '../agent/evidence';
import { evaluateRuleSet, type Facts, type RuleSetResult, type RuleTrace } from './evaluate';
import type { Rule } from './types';

export const GUARDRAIL_CODES = [
  'invalid_evidence',
  'outcome_not_auto_eligible',
  'adverse_outcome',
  'recommend_only_workspace',
  'shadow_workspace',
  'required_tool_red',
  'fx_rate_missing',
  'sensitive_hold',
] as const;
export type GuardrailCode = (typeof GUARDRAIL_CODES)[number];

export type ToolHealthState = 'unknown' | 'green' | 'amber' | 'red';

export interface GuardrailInput {
  evidence: Pick<EvidenceCheck, 'valid'>;
  outcomeAutoEligible: boolean;
  outcomeAdverse: boolean;
  workspace: { recommendOnly: boolean; shadow: boolean };
  requiredTools: readonly { name: string; health: ToolHealthState }[];
  fxRateMissing?: boolean;
  sensitiveHold?: boolean;
}

export interface OutcomeFlagSource {
  key: string;
  auto_eligible: boolean;
  adverse?: boolean;
}

export function outcomeGuardrailFlags(
  outcomes: readonly OutcomeFlagSource[],
  key: string,
): Pick<GuardrailInput, 'outcomeAutoEligible' | 'outcomeAdverse'> {
  const outcome = outcomes.find((o) => o.key === key);
  return {
    outcomeAutoEligible: outcome?.auto_eligible ?? false,
    outcomeAdverse: outcome?.adverse ?? true,
  };
}

export function checkGuardrails(input: GuardrailInput): GuardrailCode[] {
  const fired: GuardrailCode[] = [];
  if (!input.evidence.valid) fired.push('invalid_evidence');
  if (!input.outcomeAutoEligible) fired.push('outcome_not_auto_eligible');
  if (input.outcomeAdverse) fired.push('adverse_outcome');
  if (input.workspace.recommendOnly) fired.push('recommend_only_workspace');
  if (input.workspace.shadow) fired.push('shadow_workspace');
  if (input.requiredTools.some((tool) => tool.health === 'red')) fired.push('required_tool_red');
  if (input.fxRateMissing) fired.push('fx_rate_missing');
  if (input.sensitiveHold) fired.push('sensitive_hold');
  return fired;
}

export interface Disposition {
  disposition: 'auto_resolve' | 'needs_review';
  reasons: string[];
  rule_id: string | null;
  rule_disposition: 'auto_resolve' | 'needs_review';
  guardrails: GuardrailCode[];
  trace: RuleTrace[];
}

export interface DecideInput {
  rules: readonly Rule[];
  default: { disposition: 'auto_resolve' | 'needs_review'; reason: string };
  facts: Facts;
  guardrails: GuardrailInput;
}

export function decideDisposition(input: DecideInput): Disposition {
  const ruled: RuleSetResult = evaluateRuleSet(input.rules, input.default, input.facts);
  const guardrails = checkGuardrails(input.guardrails);
  const blocked = guardrails.length > 0;
  return {
    disposition: blocked ? 'needs_review' : ruled.disposition,
    reasons: blocked ? [ruled.reason, ...guardrails] : [ruled.reason],
    rule_id: ruled.rule_id,
    rule_disposition: ruled.disposition,
    guardrails,
    trace: ruled.trace,
  };
}
