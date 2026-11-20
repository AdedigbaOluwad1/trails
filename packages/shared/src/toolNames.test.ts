import { describe, expect, it } from 'vitest';
import { joinList, toolSubject, toolTitle } from './toolNames';

describe('toolTitle', () => {
  it('turns tool names into plain words a non-technical reader can follow', () => {
    expect(toolTitle('get_chain_tx')).toBe('Checked the chain transaction');
    expect(toolTitle('get_user_profile')).toBe('Checked the customer profile');
    expect(toolTitle('get_deposit_by_hash')).toBe('Checked the deposit for this hash');
    expect(toolTitle('get_nip_status')).toBe('Checked the NIP status');
    expect(toolTitle('list_authorisations')).toBe('Listed the authorisations');
    expect(toolTitle('find_related_payouts')).toBe('Searched for the related payouts');
    expect(toolTitle('settlement_status')).toBe('Checked the settlement status');
  });

  it('names the subject without the verb for sentences', () => {
    expect(toolSubject('get_wallet_ledger')).toBe('the wallet ledger');
    expect(toolSubject('')).toBe('a tool');
  });
});

describe('joinList', () => {
  it('joins with commas and a final and', () => {
    expect(joinList(['a'])).toBe('a');
    expect(joinList(['a', 'b'])).toBe('a and b');
    expect(joinList(['a', 'b', 'c'])).toBe('a, b and c');
  });
});
