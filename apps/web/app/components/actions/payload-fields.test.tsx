import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PayloadFields, payloadRows } from './payload-fields';

const payload = {
  amount_minor: 20000,
  network: 'tron',
  reference: 'axn_01M7XDJKERANRZZKKAM29B0Z3H',
  tx_hash: '0f8b91d61a675a61ac017b8f947eae2bebcd2bc452058c36a8165fef2309a8d6',
  user_id: 'usr_4cegg0b08gvvtx',
  beneficiary: { bank_code: '044', name_matched: false },
};

describe('payloadRows', () => {
  it('turns every field into a labelled row, keeping full values', () => {
    const rows = payloadRows(payload);
    expect(rows.map((row) => row.label)).toEqual([
      'Amount',
      'Network',
      'Reference',
      'Transaction hash',
      'Customer ID',
      'Bank code',
      'Name matched',
    ]);
    expect(rows.find((row) => row.path === 'tx_hash')).toMatchObject({
      kind: 'code',
      value: payload.tx_hash,
    });
    expect(rows.find((row) => row.path === 'amount_minor')).toMatchObject({ kind: 'money' });
    expect(rows.find((row) => row.path === 'beneficiary.name_matched')?.value).toBe('No');
  });
});

describe('PayloadFields', () => {
  it('shows money in the action currency and no JSON', () => {
    const html = renderToStaticMarkup(<PayloadFields payload={payload} currency="USD" />);
    expect(html).toContain('$200.00');
    expect(html).toContain(payload.tx_hash);
    expect(html).not.toContain('{');
    expect(html).not.toContain('amount_minor');
  });

  it('says so when nothing is sent', () => {
    expect(renderToStaticMarkup(<PayloadFields payload={{}} currency="USD" />)).toContain(
      'Nothing is sent with this action.',
    );
  });
});
