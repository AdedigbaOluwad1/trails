import { describe, expect, it } from 'vitest';
import { toolDefinitionSchema } from '../schemas/tools';
import { probeFactNames, probeInputFrom } from './probeInput';

const definition = toolDefinitionSchema.parse({
  name: 'get_transaction',
  description: 'Get the disputed transaction by id.',
  connection: 'bank',
  request: {
    method: 'GET',
    path: '/transactions/{transaction_id}',
    query: { customer_id: { from: 'case.customer_id' }, mode: { const: 'full' } },
  },
  inputs: {
    transaction_id: { type: 'string', bind: { from: 'case.transaction_id' } },
    region: { type: 'string', enum: ['ng', 'gh'] },
  },
  response: { example: {}, fields: [{ path: 'status', meaning: 'Status of the transaction' }] },
});

describe('probe input', () => {
  it('lists the case facts and model inputs a check needs', () => {
    expect(probeFactNames(definition).sort()).toEqual(['customer_id', 'region', 'transaction_id']);
  });

  it('builds check values only when every name has a value', () => {
    expect(probeInputFrom(definition, { transaction_id: 't1', customer_id: 'c1' })).toBeNull();
    expect(
      probeInputFrom(definition, {
        transaction_id: 't1',
        customer_id: 'c1',
        region: 'ng',
        extra: 1,
      }),
    ).toEqual({ transaction_id: 't1', customer_id: 'c1', region: 'ng' });
  });

  it('merges samples with later ones winning', () => {
    expect(
      probeInputFrom(
        definition,
        { transaction_id: 'a', customer_id: 'c', region: 'ng' },
        { region: 'gh' },
      ),
    ).toMatchObject({ region: 'gh' });
  });
});
