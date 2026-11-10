import { describe, expect, it } from 'vitest';
import { buildDefinition, emptyForm, type ToolForm } from './tool-form';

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
        probe: 'REF-1',
      },
    ],
    example: '{"data":{"status":"failed"}}',
    fields: [{ path: 'data.status', meaning: 'Status', mask: 'none' }],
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
