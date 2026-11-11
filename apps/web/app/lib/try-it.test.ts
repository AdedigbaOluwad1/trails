import { describe, expect, it } from 'vitest';
import type { ToolDefinition } from '~/api/generated/model';
import { caseFactsOf, coerce, initialValues, modelInputsOf } from './try-it';

const definition = {
  name: 'get_transaction',
  description: 'Get the disputed transaction.',
  connection: 'bank',
  request: {
    method: 'GET',
    path: '/transactions/{transaction_id}',
    query: {
      customer_id: { from: 'case.customer_id' },
      mode: { const: 'full' },
      region: { input: 'region' },
      deep: { from: 'case.summary.deep' },
    },
  },
  inputs: {
    transaction_id: { type: 'string', bind: { from: 'case.transaction_id' } },
    amount: { type: 'integer', bind: { from: 'case.amount_minor' } },
    region: { type: 'string', enum: ['ng', 'gh'] },
  },
  response: { example: {}, fields: [], max_bytes: 1024, cache_seconds: 0 },
} as unknown as ToolDefinition;

describe('try it helpers', () => {
  it('asks the model only for inputs without a binding', () => {
    expect(modelInputsOf(definition)).toEqual([{ name: 'region', type: 'string' }]);
  });

  it('lists the case facts a tool reads, keeping input types and skipping nested ones', () => {
    const { facts, nested } = caseFactsOf(definition);
    expect(facts).toEqual([
      { name: 'transaction_id', type: 'string' },
      { name: 'amount_minor', type: 'integer' },
      { name: 'customer_id', type: 'string' },
    ]);
    expect(nested).toEqual(['case.summary.deep']);
  });

  it('coerces text to the input type', () => {
    expect(coerce(' 42 ', 'integer')).toBe(42);
    expect(coerce('true', 'boolean')).toBe(true);
    expect(coerce(' ab ', 'string')).toBe('ab');
  });

  it('prefills from the first source that has the name', () => {
    expect(initialValues(['a', 'b', 'c'], { a: 1 }, { a: 2, b: 'x' })).toEqual({
      a: '1',
      b: 'x',
      c: '',
    });
  });
});
