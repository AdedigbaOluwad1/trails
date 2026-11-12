import { describe, expect, it } from 'vitest';
import { CASE_TYPE_DEFINITION } from '~/mocks/seed';
import type { ToolDefinition } from '~/api/generated/model';
import { factsFor, validateDefinition } from './case-type-form';

describe('validateDefinition', () => {
  it('accepts the seeded case type', () => {
    expect(validateDefinition(CASE_TYPE_DEFINITION)).toEqual({});
  });

  it('flags an action whose outcome was removed', () => {
    const def = {
      ...CASE_TYPE_DEFINITION,
      outcomes: CASE_TYPE_DEFINITION.outcomes.filter((o) => o.key !== 'reverse_debit'),
    };
    expect(Object.keys(validateDefinition(def))).toContain('actions.0.on_outcome');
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

describe('action validation', () => {
  const base = () => structuredClone(CASE_TYPE_DEFINITION);
  it('accepts a well formed external action and flags bad ones', () => {
    const def = base();
    const outcome = def.outcomes[0]!.key;
    def.actions = [
      {
        key: 'post_reversal',
        on_outcome: outcome,
        kind: 'external',
        delivery: { type: 'webhook', endpoint: 'core_banking' },
        params: { amount: { from: 'case.amount_minor' }, note: { const: 'x' } },
        requires_approval: true,
      },
    ];
    const ok = validateDefinition(def);
    expect(Object.keys(ok).filter((k) => k.startsWith('actions.'))).toEqual([]);

    def.actions = [
      {
        key: 'Bad Key',
        on_outcome: 'missing',
        kind: 'external',
        delivery: { type: 'webhook', endpoint: '' },
        params: { amount: { from: 'nonsense' } },
        confirm_with: { tool: 'not_used', expect: { path: '', eq: 'x' } },
        max_amount_minor: -5,
      },
    ];
    const errors = validateDefinition(def);
    expect(errors['actions.0.key']).toBeDefined();
    expect(errors['actions.0.on_outcome']).toBeDefined();
    expect(errors['actions.0.endpoint']).toBeDefined();
    expect(errors['actions.0.params.amount']).toBeDefined();
    expect(errors['actions.0.confirm_tool']).toBeDefined();
    expect(errors['actions.0.confirm_path']).toBeDefined();
    expect(errors['actions.0.max_amount_minor']).toBeDefined();
  });

  it('flags duplicate action keys and a bad intake pattern', () => {
    const def = base();
    const outcome = def.outcomes[0]!.key;
    def.actions = [
      { key: 'close_it', on_outcome: outcome, kind: 'internal', operation: 'close' },
      { key: 'close_it', on_outcome: outcome, kind: 'internal', operation: 'note' },
    ];
    def.intake.fields[0] = { ...def.intake.fields[0]!, pattern: '(' };
    const errors = validateDefinition(def);
    expect(errors['actions.1.key']).toBe('Action keys must be unique.');
    expect(errors['intake.0.pattern']).toBeDefined();
  });
});

describe('factsFor', () => {
  it('offers decision, case and tool facts, only for tools the case type uses', () => {
    const tool = (name: string, path: string): ToolDefinition => ({
      name,
      description: 'A tool.',
      connection: 'core',
      request: { method: 'GET', path: '/x' },
      inputs: {},
      response: { example: {}, fields: [{ path, meaning: 'A field' }] },
    });
    const facts = factsFor(CASE_TYPE_DEFINITION, [
      tool('get_transaction', 'status'),
      tool('unused_tool', 'anything'),
    ]);
    expect(facts).toContain('decision.confidence');
    expect(facts).toContain('case.reference');
    expect(facts).toContain('tool.get_transaction.status');
    expect(facts).not.toContain('tool.unused_tool.anything');
  });
});
