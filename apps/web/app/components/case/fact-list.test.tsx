import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { TraceFact } from '~/api/generated/model';
import { FactList } from './fact-list';

const fact = (over: Partial<TraceFact>): TraceFact => ({
  path: 'data.status',
  label: 'Payout status',
  kind: 'text',
  value: 'not_booked',
  masked: false,
  documented: true,
  ...over,
});

const render = (facts: TraceFact[], currency: 'NGN' | 'USD' = 'NGN') =>
  renderToString(<FactList facts={facts} currency={currency} />);

describe('FactList', () => {
  it('shows labels and readable values instead of paths and codes', () => {
    const html = render([fact({})]);
    expect(html).toContain('Payout status');
    expect(html).toContain('Not booked');
    expect(html).not.toContain('data.status');
    expect(html).not.toContain('not_booked');
  });

  it('formats money in the case currency', () => {
    expect(render([fact({ kind: 'money_minor', value: 500000, label: 'Amount' })])).toContain(
      '₦5,000.00',
    );
    expect(render([fact({ kind: 'money_minor', value: 2500, label: 'Amount' })], 'USD')).toContain(
      '$25.00',
    );
  });

  it('keeps masked values masked and says so', () => {
    const html = render([fact({ value: '****4821', masked: true, label: 'Account' })]);
    expect(html).toContain('****4821');
    expect(html).toContain('masked');
  });

  it('shows booleans and missing values in words', () => {
    const html = render([
      fact({ path: 'a', kind: 'boolean', value: true, label: 'Finalized' }),
      fact({ path: 'b', value: null, label: 'Credited at' }),
    ]);
    expect(html).toContain('Yes');
    expect(html).toContain('Not given');
  });

  it('puts undocumented fields in a collapsed group, never as JSON', () => {
    const html = render([
      fact({}),
      fact({ path: 'data.extra', label: 'data.extra', documented: false }),
    ]);
    expect(html).toContain('<details');
    expect(html).toContain('Other fields (1)');
    expect(html).not.toMatch(/[{}]\s*"/);
  });

  it('says plainly when nothing documented came back', () => {
    expect(render([])).toContain('returned none of its documented fields');
  });
});
