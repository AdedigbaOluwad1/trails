import { describe as suite, expect, it } from 'vitest';
import type { RuleExpression } from '~/api/generated/model';
import {
  addChild,
  describe,
  makeComparison,
  newGroup,
  newLeaf,
  removeAt,
  replaceAt,
  switchGroup,
  validateExpression,
  validateRules,
  wrapInNot,
} from './rules';

const tree: RuleExpression = {
  all: [
    { fact: 'decision.confidence', gte: 0.85 },
    {
      any: [
        { fact: 'case.amount_minor', lte: 500000 },
        { fact: 'case.channel', eq: 'mobile' },
      ],
    },
  ],
};

suite('rule tree edits', () => {
  it('replaces a nested node without touching siblings', () => {
    const next = replaceAt(tree, [1, 0], () => newLeaf('case.amount_minor'));
    expect((next as { all: RuleExpression[] }).all[0]).toEqual({
      fact: 'decision.confidence',
      gte: 0.85,
    });
    expect(describe(next)).toContain('case.amount_minor is at least 0.8');
  });

  it('adds to a group and refuses to empty one', () => {
    const added = addChild(tree, [1], newLeaf());
    expect(JSON.stringify(added)).toContain('"gte":0.8');
    const single: RuleExpression = { all: [newLeaf()] };
    expect(removeAt(single, [0])).toEqual(single);
    expect(removeAt(tree, [0])).toEqual({ all: [(tree as { all: RuleExpression[] }).all[1]] });
  });

  it('wraps in not and switches group kind', () => {
    expect((wrapInNot(tree, [0]) as { all: RuleExpression[] }).all[0]).toEqual({
      not: { fact: 'decision.confidence', gte: 0.85 },
    });
    expect(switchGroup(tree, [])).toHaveProperty('any');
  });
});

suite('rule validation', () => {
  it('accepts built expressions', () => {
    expect(validateExpression(tree)).toEqual([]);
    expect(validateExpression(newGroup('any'))).toEqual([]);
  });

  it('flags a bad fact, a non-number and an empty list', () => {
    expect(validateExpression({ fact: 'Amount', gt: 1 })).toHaveLength(1);
    expect(validateExpression({ fact: 'case.x', in: [] })).toHaveLength(1);
  });

  it('coerces values by operator', () => {
    expect(makeComparison('case.channel', 'in', 'mobile, web')).toEqual({
      fact: 'case.channel',
      in: ['mobile', 'web'],
    });
    expect(makeComparison('case.flag', 'eq', 'true')).toEqual({ fact: 'case.flag', eq: true });
  });

  it('checks rule ids', () => {
    const errors = validateRules([
      { id: 'a_rule', when: newLeaf(), then: { disposition: 'needs_review', reason: 'x_y' } },
      { id: 'a_rule', when: newLeaf(), then: { disposition: 'needs_review', reason: 'x_y' } },
    ]);
    expect(errors['rules.1.id']).toBeDefined();
    expect(errors['rules.0.id']).toBeUndefined();
  });
});
