import { describe, expect, it } from 'vitest';
import type { ToolDefinition } from '~/api/generated/model';
import {
  buildDefinition,
  emptyForm,
  formFromDefinition,
  probeNamesOf,
  type ToolForm,
} from './tool-form';

function valid(): ToolForm {
  return {
    ...emptyForm(),
    name: 'get_transaction',
    description: 'Fetch a transaction from the bank.',
    connection: 'demo-bank',
    path: '/transaction/{reference}',
    inputs: [
      {
        name: 'reference',
        type: 'string',
        description: '',
        source: 'case',
        bindValue: 'case.reference',
        enumValues: '',
        pattern: '',
        maxLength: '',
      },
    ],
    probe: { reference: 'REF-1' },
    example: '{"data":{"status":"failed"}}',
    fields: [{ path: 'data.status', meaning: 'Status', label: '', mask: 'none', kind: 'none' }],
  };
}

describe('buildDefinition', () => {
  it('builds a definition from a valid form', () => {
    const { definition, errors } = buildDefinition(valid());
    expect(errors).toEqual({});
    expect(definition?.request.path).toBe('/transaction/{reference}');
    expect(definition?.inputs.reference?.bind).toEqual({ from: 'case.reference' });
    expect(definition?.health?.probe_input).toEqual({ reference: 'REF-1' });
  });

  it('rejects a path placeholder with no input', () => {
    const form = { ...valid(), inputs: [] };
    expect(buildDefinition(form).errors.path).toMatch(/reference/);
  });

  it('rejects free text the model supplies without an enum or pattern', () => {
    const form = valid();
    form.inputs[0] = { ...form.inputs[0]!, source: 'model', bindValue: '' };
    expect(buildDefinition(form).errors['inputs.0.enum']).toBeDefined();
    form.inputs[0]!.enumValues = 'a, b';
    expect(buildDefinition(form).errors['inputs.0.enum']).toBeUndefined();
  });

  it('rejects a sample that is not a JSON object', () => {
    expect(buildDefinition({ ...valid(), example: '[1]' }).errors.example).toBeDefined();
    expect(buildDefinition({ ...valid(), example: '{' }).errors.example).toBeDefined();
  });

  it('rejects a bad name and an empty field list', () => {
    const form = { ...valid(), name: 'Get Transaction', fields: [] };
    const { errors, definition } = buildDefinition(form);
    expect(definition).toBeNull();
    expect(errors.name).toBeDefined();
    expect(errors.fields).toBeDefined();
  });
});

describe('analyst labels and timeline tags', () => {
  it('keeps the label and the timeline tag through an edit', () => {
    const form = valid();
    form.fields[0] = {
      ...form.fields[0]!,
      label: 'Deposit status',
      timeline: { order: 2, label: 'Credited to the wallet', reached_when: 'credited' },
    };
    const built = buildDefinition(form).definition!;
    expect(built.response.fields[0]).toMatchObject({
      label: 'Deposit status',
      timeline: { order: 2, label: 'Credited to the wallet', reached_when: 'credited' },
    });
    const again = formFromDefinition(built as ToolDefinition);
    expect(again.fields[0]?.label).toBe('Deposit status');
    expect(buildDefinition(again).definition?.response.fields[0]?.timeline).toEqual(
      built.response.fields[0]?.timeline,
    );
  });

  it('leaves the label out when it is blank', () => {
    expect(buildDefinition(valid()).definition?.response.fields[0]).not.toHaveProperty('label');
  });
});

describe('query parameters, limits and kinds', () => {
  it('builds query bindings of every source', () => {
    const form = valid();
    form.inputs.push({
      name: 'region',
      type: 'string',
      description: '',
      source: 'model',
      bindValue: '',
      enumValues: 'ng, gh',
      pattern: '',
      maxLength: '',
    });
    form.query = [
      { name: 'customer_id', source: 'case', value: 'case.customer_id', constKind: 'string' },
      { name: 'mode', source: 'const', value: 'full', constKind: 'string' },
      { name: 'page', source: 'const', value: '2', constKind: 'number' },
      { name: 'region', source: 'input', value: 'region', constKind: 'string' },
    ];
    const { definition, errors } = buildDefinition(form);
    expect(errors).toEqual({});
    expect(definition?.request.query).toEqual({
      customer_id: { from: 'case.customer_id' },
      mode: { const: 'full' },
      page: { const: 2 },
      region: { input: 'region' },
    });
  });

  it('rejects a query value that names no input or is not a case field', () => {
    const form = valid();
    form.query = [
      { name: 'region', source: 'input', value: 'nope', constKind: 'string' },
      { name: 'who', source: 'case', value: 'customer', constKind: 'string' },
      { name: 'bad name', source: 'const', value: 'x', constKind: 'string' },
    ];
    const { errors } = buildDefinition(form);
    expect(errors['query.0.value']).toBeDefined();
    expect(errors['query.1.value']).toBeDefined();
    expect(errors['query.2.name']).toBeDefined();
  });

  it('validates cache seconds and max bytes', () => {
    const { errors } = buildDefinition({ ...valid(), cacheSeconds: '4000', maxBytes: '10' });
    expect(errors.cacheSeconds).toBeDefined();
    expect(errors.maxBytes).toBeDefined();
    const ok = buildDefinition({ ...valid(), cacheSeconds: '60', maxBytes: '2048' });
    expect(ok.definition?.response).toMatchObject({ cache_seconds: 60, max_bytes: 2048 });
  });

  it('keeps a field kind and rejects a bad pattern', () => {
    const form = valid();
    form.fields[0] = { ...form.fields[0]!, kind: 'money_minor' };
    expect(buildDefinition(form).definition?.response.fields[0]?.kind).toBe('money_minor');
    form.inputs[0] = {
      ...form.inputs[0]!,
      source: 'model',
      bindValue: '',
      pattern: '[unclosed',
    };
    expect(buildDefinition(form).errors['inputs.0.pattern']).toBeDefined();
    form.inputs[0]!.pattern = '[A-Z]{3}-\\d+';
    form.inputs[0]!.maxLength = '20';
    expect(buildDefinition(form).definition?.inputs.reference).toMatchObject({
      pattern: '[A-Z]{3}-\\d+',
      max_length: 20,
    });
  });

  it('asks for case facts and model inputs as check values, and skips health when one is missing', () => {
    const form = valid();
    form.query = [
      { name: 'customer_id', source: 'case', value: 'case.customer_id', constKind: 'string' },
    ];
    expect(probeNamesOf(form).map((p) => p.name)).toEqual(['reference', 'customer_id']);
    expect(buildDefinition(form).definition?.health).toBeUndefined();
    form.probe = { reference: 'REF-1', customer_id: 'cus_1' };
    expect(buildDefinition(form).definition?.health?.probe_input).toEqual({
      reference: 'REF-1',
      customer_id: 'cus_1',
    });
  });

  it('round trips a definition without losing query, kinds or limits', () => {
    const definition = {
      name: 'get_transaction',
      description: 'Get the disputed transaction.',
      connection: 'bank',
      request: {
        method: 'GET',
        path: '/transactions/{transaction_id}',
        query: { customer_id: { from: 'case.customer_id' }, page: { const: 2 } },
      },
      inputs: { transaction_id: { type: 'string', bind: { from: 'case.transaction_id' } } },
      response: {
        example: { amount_minor: 100 },
        fields: [{ path: 'amount_minor', meaning: 'Amount in kobo', kind: 'money_minor' }],
        max_bytes: 16384,
        cache_seconds: 30,
      },
      limits: { timeout_ms: 5000, per_minute: 120 },
      health: { probe_input: { transaction_id: 't1', customer_id: 'c1' }, interval_seconds: 600 },
    } as unknown as ToolDefinition;
    const { definition: rebuilt, errors } = buildDefinition(formFromDefinition(definition));
    expect(errors).toEqual({});
    expect(rebuilt).toEqual(definition);
  });
});
