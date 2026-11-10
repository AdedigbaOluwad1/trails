import { describe, expect, it } from 'vitest';
import { CASE_TYPE_DEFINITION } from '~/mocks/seed';
import { validateDefinition } from './case-type-form';

describe('validateDefinition', () => {
  it('accepts the seeded case type', () => {
    expect(validateDefinition(CASE_TYPE_DEFINITION)).toEqual({});
  });

  it('flags an action whose outcome was removed', () => {
    const def = {
      ...CASE_TYPE_DEFINITION,
      outcomes: CASE_TYPE_DEFINITION.outcomes.filter((o) => o.key !== 'reverse_debit'),
    };
    expect(Object.keys(validateDefinition(def))).toContain('actions.0');
  });

  it('flags duplicate outcome keys and missing tools', () => {
    const def = {
      ...CASE_TYPE_DEFINITION,
      tools: [],
      outcomes: [CASE_TYPE_DEFINITION.outcomes[0]!, CASE_TYPE_DEFINITION.outcomes[0]!],
    };
    const errors = validateDefinition(def);
    expect(errors.tools).toBeDefined();
    expect(errors['outcomes.1.key']).toBeDefined();
  });
});
