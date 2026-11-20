import { describe, expect, it } from 'vitest';
import { factsFrom } from './traceFacts';

const fields = [
  { path: 'data.status', meaning: 'Payout status', enum: ['failed', 'paid'] },
  { path: 'data.amount', meaning: 'Amount', kind: 'money_minor' as const },
  { path: 'data.account', meaning: 'Account', mask: 'account' as const },
  { path: 'data.missing', meaning: 'Never returned' },
];

describe('factsFrom', () => {
  it('labels documented fields in their documented order and keeps kinds and masks', () => {
    const facts = factsFrom(
      { 'data.status': 'failed', 'data.amount': 500000, 'data.account': '****4821' },
      fields,
    );
    expect(facts).toEqual([
      {
        path: 'data.status',
        label: 'Payout status',
        kind: 'text',
        value: 'failed',
        masked: false,
        documented: true,
      },
      {
        path: 'data.amount',
        label: 'Amount',
        kind: 'money_minor',
        value: 500000,
        masked: false,
        documented: true,
      },
      {
        path: 'data.account',
        label: 'Account',
        kind: 'text',
        value: '****4821',
        masked: true,
        documented: true,
      },
    ]);
  });

  it('lists undocumented keys separately and never passes objects through', () => {
    const facts = factsFrom({ 'data.status': null, 'data.extra': { nested: true } }, fields);
    expect(facts.map((f) => [f.path, f.value, f.documented])).toEqual([
      ['data.status', null, true],
      ['data.extra', null, false],
    ]);
  });

  it('shows the analyst label when the field has one, and the meaning otherwise', () => {
    const facts = factsFrom({ 'data.status': 'not_booked', 'data.amount': 1 }, [
      { path: 'data.status', meaning: 'Deposit status, or not_booked', label: 'Deposit status' },
      { path: 'data.amount', meaning: 'Amount in cents', kind: 'money_minor' as const },
    ]);
    expect(facts.map((fact) => fact.label)).toEqual(['Deposit status', 'Amount in cents']);
  });

  it('returns nothing for an empty or failed result', () => {
    expect(factsFrom(undefined, fields)).toEqual([]);
    expect(factsFrom([], fields)).toEqual([]);
  });
});
