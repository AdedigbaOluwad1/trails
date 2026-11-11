import { describe, expect, it } from 'vitest';
import type { IntakeField } from '~/api/generated/model';
import { buildIntake } from './new-case';

const fields: IntakeField[] = [
  { key: 'reference', label: 'Reference', type: 'string', pattern: '^[A-Z]{2}-\\d+$' },
  { key: 'amount_minor', label: 'Amount', type: 'money_minor' },
  { key: 'attempts', label: 'Attempts', type: 'integer', required: false },
  { key: 'channel', label: 'Channel', type: 'enum', enum: ['card', 'transfer'] },
  { key: 'urgent', label: 'Urgent', type: 'boolean' },
];

describe('buildIntake', () => {
  it('converts naira to kobo and keeps typed values', () => {
    const { intake, errors } = buildIntake(fields, {
      reference: 'TX-1001',
      amount_minor: '25000.50',
      channel: 'card',
      urgent: 'true',
    });
    expect(errors).toEqual({});
    expect(intake).toEqual({
      reference: 'TX-1001',
      amount_minor: 2500050,
      channel: 'card',
      urgent: true,
    });
  });

  it('flags missing, malformed and out of list values', () => {
    const { errors } = buildIntake(fields, {
      reference: 'nope',
      amount_minor: '12.345',
      attempts: '1.5',
      channel: 'cheque',
    });
    expect(Object.keys(errors).sort()).toEqual([
      'amount_minor',
      'attempts',
      'channel',
      'reference',
    ]);
  });

  it('skips an empty optional field and requires the rest', () => {
    const { intake, errors } = buildIntake(fields, {});
    expect(intake.attempts).toBeUndefined();
    expect(errors.reference).toBe('This field is required.');
    expect(errors.attempts).toBeUndefined();
  });
});
