import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { actionDefinitionSchema } from '../schemas/actionDefs';
import { bindActionParams, BindingError } from './binding';

const context = {
  actionId: 'axn_1',
  facts: { transaction_id: 'txn_9', amount_minor: 450000, customer: { id: 'cus_1' } },
  toolOutputs: new Map<string, unknown>([['get_settlement', { status: 'failed', ref: 'R-1' }]]),
};

describe('binding action params', () => {
  it('binds case values, tool values, constants and the action id', () => {
    expect(
      bindActionParams(
        {
          transaction_id: { from: 'case.transaction_id' },
          customer: { from: 'case.customer.id' },
          settlement: { from: 'tool.get_settlement.status' },
          channel: { const: 'web' },
          idempotency_key: { from: 'action.id' },
          amount_minor: { from: 'case.amount_minor' },
        },
        context,
      ),
    ).toEqual({
      transaction_id: 'txn_9',
      customer: 'cus_1',
      settlement: 'failed',
      channel: 'web',
      idempotency_key: 'axn_1',
      amount_minor: 450000,
    });
  });

  it.each(['decision.amount_minor', 'decision.account', 'evidence.0.path', 'model.amount'])(
    'refuses to bind money or accounts from %s',
    (from) => {
      expect(() => bindActionParams({ amount_minor: { from } }, context)).toThrow(BindingError);
    },
  );

  it('rejects such a binding in the action definition itself', () => {
    const result = actionDefinitionSchema.safeParse({
      key: 'reverse',
      kind: 'external',
      on_outcome: 'reverse_debit',
      delivery: { type: 'webhook', endpoint: 'core' },
      params: { amount_minor: { from: 'decision.amount_minor' } },
    });
    expect(result.success).toBe(false);
  });

  it('fails when a bound value is missing or not a scalar', () => {
    expect(() => bindActionParams({ x: { from: 'case.nothing' } }, context)).toThrow(
      /no value/,
    );
    expect(() => bindActionParams({ x: { from: 'case.customer' } }, context)).toThrow(
      BindingError,
    );
    expect(() => bindActionParams({ x: { from: 'tool.other.status' } }, context)).toThrow(
      BindingError,
    );
  });
});

describe('action code', () => {
  function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return sources(path);
      return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
    });
  }

  it('never reads action params from the decision', () => {
    for (const file of sources(__dirname)) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/from:\s*['"`]decision\./);
      expect(text, file).not.toMatch(/\.decision\.[a-z_]+\s*(?:as|\?\?)?[^;\n]*params/i);
    }
  });
});
