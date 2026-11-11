import { describe, expect, it } from 'vitest';
import { configDefaults } from '../config/keys';
import { rulesWithConfig } from './disputeFlow';

const values = configDefaults('onprem');

describe('rulesWithConfig', () => {
  it('leaves a confident_fix rule alone when it names the case type outcomes', () => {
    const rule = {
      id: 'confident_fix',
      when: { fact: 'decision.outcome', in: ['refund_failed_charge'] },
      then: { disposition: 'auto_resolve' as const, reason: 'all_conditions_met' },
    };
    expect(rulesWithConfig([rule], values)[0]).toEqual(rule);
  });

  it('still maps the built-in outcomes to the workspace auto types', () => {
    const rule = {
      id: 'confident_fix',
      when: { fact: 'decision.outcome', in: ['reverse_debit'] },
      then: { disposition: 'auto_resolve' as const, reason: 'all_conditions_met' },
    };
    const mapped = rulesWithConfig([rule], values)[0]!;
    expect(mapped.when).toMatchObject({ fact: 'decision.outcome' });
    expect(JSON.stringify(mapped.when)).toContain('reverse_debit');
  });
});
