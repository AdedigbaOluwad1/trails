import type { ConfigUpdate, ConfigValues } from './generated/model';
import type { PolicyConfig } from './types';

export function toPolicyConfig(values: ConfigValues): PolicyConfig {
  return {
    confidence_threshold: values['policy.confidence_threshold'],
    value_cap_minor: values['policy.value_cap_minor'],
    fx_rates: values['policy.fx_rates'],
    execution_mode: values['policy.execution_mode'],
    max_steps: values['agent.max_steps'],
  };
}

export function toConfigUpdate(update: Partial<PolicyConfig>): ConfigUpdate {
  const out: ConfigUpdate = {};
  if (update.confidence_threshold !== undefined) {
    out['policy.confidence_threshold'] = update.confidence_threshold;
  }
  if (update.value_cap_minor !== undefined) out['policy.value_cap_minor'] = update.value_cap_minor;
  if (update.fx_rates !== undefined) out['policy.fx_rates'] = update.fx_rates;
  if (update.execution_mode !== undefined) out['policy.execution_mode'] = update.execution_mode;
  if (update.max_steps !== undefined) out['agent.max_steps'] = update.max_steps;
  return out;
}
