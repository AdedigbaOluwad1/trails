import { describe, expect, it } from 'vitest';
import { toolDefinitionSchema } from '../schemas/tools';
import { InputError, resolveInputs, type ToolDefinitionData } from './inputs';
import { buildRequest, RequestBuildError } from './request';

const BASE = 'https://api.bank.example/v2';

function def(pattern: string, extra: Partial<ToolDefinitionData> = {}): ToolDefinitionData {
  return toolDefinitionSchema.parse({
    name: 'lookup',
    description: 'Looks up a thing by reference.',
    connection: 'bank',
    request: {
      method: 'GET',
      path: '/accounts/{reference}/transactions',
      query: { customer: { from: 'case.customer_id' }, kind: { const: 'debit' } },
    },
    inputs: {
      reference: { type: 'string', pattern },
      customer_ref: { type: 'string', bind: { from: 'case.customer_id' } },
    },
    response: {
      example: { a: 1 },
      fields: [{ path: 'a', meaning: 'A value' }],
    },
    ...extra,
  });
}

const facts = { customer_id: 'cus_1', transaction: { id: 'txn_9' } };

const hostile = [
  '../../admin',
  '//evil.com',
  'a/b',
  'a?x=1',
  'a#f',
  '%2e%2e',
  '..',
  '.',
  'a\r\nHost: evil.com',
  '\\evil',
  'http://evil.com',
  '@evil.com',
  'x@evil.com',
  'a b',
  '%2f',
  'a%00b',
  'evil.com:443',
];

function attempt(pattern: string, value: string) {
  const definition = def(pattern);
  const inputs = resolveInputs(definition, { reference: value }, facts);
  return buildRequest(BASE, definition, inputs, facts);
}

describe('model-supplied strings cannot change host or path', () => {
  for (const pattern of ['[A-Za-z0-9_-]+', '.+', '[^ ]+']) {
    it(`holds for pattern ${pattern}`, () => {
      for (const value of hostile) {
        try {
          const built = attempt(pattern, value);
          expect(built.url.origin).toBe('https://api.bank.example');
          expect(built.url.pathname.startsWith('/v2/accounts/')).toBe(true);
          expect(built.url.pathname.endsWith('/transactions')).toBe(true);
          expect(built.url.pathname.split('/').filter(Boolean)).toHaveLength(4);
          expect(built.url.hash).toBe('');
          expect(built.url.username).toBe('');
        } catch (error) {
          expect([InputError, RequestBuildError].some((k) => error instanceof k)).toBe(true);
        }
      }
    });
  }

  it('percent-encodes a value that is allowed through', () => {
    const built = attempt('.+', 'a b');
    expect(built.url.pathname).toBe('/v2/accounts/a%20b/transactions');
  });

  it('encodes slashes inside a segment', () => {
    const built = attempt('.+', 'a/b');
    expect(built.url.pathname).toBe('/v2/accounts/a%2Fb/transactions');
  });

  it('cannot add or override query parameters', () => {
    const built = attempt('.+', 'x&customer=cus_evil');
    expect(built.url.searchParams.get('customer')).toBe('cus_1');
    expect([...built.url.searchParams.keys()].sort()).toEqual(['customer', 'kind']);
  });
});

describe('resolveInputs', () => {
  const definition = def('[A-Za-z0-9_-]+');

  it('fills bound inputs from the case and constants', () => {
    expect(resolveInputs(definition, { reference: 'abc' }, facts)).toEqual({
      reference: 'abc',
      customer_ref: 'cus_1',
    });
  });

  it('rejects unknown, bound and missing arguments', () => {
    expect(() => resolveInputs(definition, { reference: 'a', extra: 1 }, facts)).toThrow(
      expect.objectContaining({ code: 'unknown_argument' }),
    );
    expect(() =>
      resolveInputs(definition, { reference: 'a', customer_ref: 'cus_evil' }, facts),
    ).toThrow(expect.objectContaining({ code: 'bound_argument' }));
    expect(() => resolveInputs(definition, {}, facts)).toThrow(
      expect.objectContaining({ code: 'missing_argument' }),
    );
  });

  it('requires the whole value to match the pattern', () => {
    expect(() => resolveInputs(definition, { reference: 'abc/../x' }, facts)).toThrow(
      expect.objectContaining({ code: 'pattern_mismatch' }),
    );
  });

  it('rejects wrong types, long values and unsafe characters', () => {
    expect(() => resolveInputs(definition, { reference: 5 }, facts)).toThrow(
      expect.objectContaining({ code: 'wrong_type' }),
    );
    expect(() => resolveInputs(definition, { reference: 'a'.repeat(201) }, facts)).toThrow(
      expect.objectContaining({ code: 'too_long' }),
    );
    expect(() => resolveInputs(def('.+'), { reference: 'a\nb' }, facts)).toThrow(
      expect.objectContaining({ code: 'unsafe_value' }),
    );
  });

  it('fails when a bound case field is missing', () => {
    expect(() => resolveInputs(definition, { reference: 'a' }, {})).toThrow(
      expect.objectContaining({ code: 'case_field_missing' }),
    );
  });
});

describe('tool definition schema', () => {
  it('accepts a query value taken from a model input and rejects a missing one', () => {
    const ok = def('[0-9]+', {
      request: {
        method: 'GET',
        path: '/accounts/{reference}/transactions',
        query: { ref: { input: 'reference' } },
      },
    });
    const built = buildRequest(BASE, ok, resolveInputs(ok, { reference: '123' }, facts), facts);
    expect(built.url.searchParams.get('ref')).toBe('123');
    expect(
      toolDefinitionSchema.safeParse({
        ...ok,
        request: { method: 'GET', path: '/x/{reference}', query: { ref: { input: 'nope' } } },
      }).success,
    ).toBe(false);
  });
});
