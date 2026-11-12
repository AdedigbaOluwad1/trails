import { describe, expect, it } from 'vitest';
import { toConfigUpdate, toPolicyConfig } from './config-map';
import type { ConfigValues } from './generated/model';

const values: ConfigValues = {
  'policy.confidence_threshold': 0.9,
  'policy.value_cap_minor': 5_000_000,
  'policy.fx_rates': { USD: 150_000 },
  'policy.auto_types': ['failed_transfer_debit', 'duplicate_charge'],
  'policy.review_types': ['unauthorised_payment', 'merchant_non_delivery'],
  'policy.min_evidence_for_auto': 2,
  'policy.execution_mode': 'execute',
  'agent.max_steps': 8,
  'agent.duplicate_window_minutes': 10,
  'ai.active_profile': 'onprem',
};

describe('toPolicyConfig', () => {
  it('picks the settings the screen edits', () => {
    expect(toPolicyConfig(values)).toEqual({
      confidence_threshold: 0.9,
      value_cap_minor: 5_000_000,
      fx_rates: { USD: 150_000 },
      execution_mode: 'execute',
      max_steps: 8,
    });
  });
});

describe('toConfigUpdate', () => {
  it('maps screen fields to the API keys and sends only what changed', () => {
    expect(toConfigUpdate({ confidence_threshold: 0.8 })).toEqual({
      'policy.confidence_threshold': 0.8,
    });
    expect(
      toConfigUpdate({
        value_cap_minor: 100,
        execution_mode: 'recommend_only',
        max_steps: 5,
        confidence_threshold: 1,
      }),
    ).toEqual({
      'policy.confidence_threshold': 1,
      'policy.value_cap_minor': 100,
      'policy.execution_mode': 'recommend_only',
      'agent.max_steps': 5,
    });
  });

  it('keeps zero values and ignores missing ones', () => {
    expect(toConfigUpdate({ value_cap_minor: 0 })).toEqual({ 'policy.value_cap_minor': 0 });
    expect(toConfigUpdate({})).toEqual({});
  });

  it('sends the exchange rates as one record', () => {
    expect(toConfigUpdate({ fx_rates: { GBP: 190_000 } })).toEqual({
      'policy.fx_rates': { GBP: 190_000 },
    });
    expect(toConfigUpdate({ fx_rates: {} })).toEqual({ 'policy.fx_rates': {} });
  });
});
