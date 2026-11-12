import { describe, expect, it } from 'vitest';
import {
  EMPTY_DRAFT,
  buildDefinition,
  fieldKeyFromLabel,
  keyFromName,
  validateDraft,
  type CaseTypeDraft,
} from './case-type-draft';

const valid: CaseTypeDraft = {
  name: 'Card chargeback',
  key: 'card-chargeback',
  slaHours: '72',
  instructions: 'Check the transaction and decide whether the chargeback is valid.',
  fields: [{ key: 'transaction_id', label: 'Transaction', type: 'string' }],
  tools: ['get_transaction'],
};

describe('case type draft', () => {
  it('derives keys from names and labels', () => {
    expect(keyFromName('  Card Chargeback! ')).toBe('card-chargeback');
    expect(fieldKeyFromLabel('Transaction ID')).toBe('transaction_id');
  });

  it('accepts a complete draft', () => {
    expect(validateDraft(valid)).toEqual({});
  });

  it('flags every missing piece of an empty draft', () => {
    const errors = validateDraft(EMPTY_DRAFT);
    expect(Object.keys(errors)).toEqual(
      expect.arrayContaining(['name', 'key', 'instructions', 'tools', 'fields.0.key']),
    );
  });

  it('rejects duplicate field keys and an out of range SLA', () => {
    const errors = validateDraft({
      ...valid,
      slaHours: '5000',
      fields: [valid.fields[0]!, { key: 'transaction_id', label: 'Again', type: 'string' }],
    });
    expect(errors.slaHours).toBeDefined();
    expect(errors['fields.1.key']).toBe('Keys must be unique.');
  });

  it('builds a definition with two manual outcomes and a review default', () => {
    const definition = buildDefinition(valid);
    expect(definition.outcomes.map((o) => o.key)).toEqual(['approve', 'needs_manual_review']);
    expect(definition.outcomes.every((o) => !o.auto_eligible)).toBe(true);
    expect(definition.default?.disposition).toBe('needs_review');
    expect(definition.sla_hours).toBe(72);
    expect(definition.tools).toEqual([{ name: 'get_transaction', required: true }]);
  });
});

describe('enum fields in a draft', () => {
  it('needs allowed values and builds them into the definition', () => {
    const draft: CaseTypeDraft = {
      ...valid,
      fields: [{ key: 'reason', label: 'Reason', type: 'enum', values: '' }],
    };
    expect(validateDraft(draft)['fields.0.values']).toBeDefined();
    const filled = { ...draft, fields: [{ ...draft.fields[0]!, values: 'duplicate, fraud ,' }] };
    expect(validateDraft(filled)['fields.0.values']).toBeUndefined();
    expect(buildDefinition(filled).intake.fields[0]?.enum).toEqual(['duplicate', 'fraud']);
  });
});
