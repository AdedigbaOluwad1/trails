import { describe, expect, it } from 'vitest';
import { shortRef } from '~/lib/format';

describe('shortRef', () => {
  it('shortens a long reference such as a transaction hash in the middle', () => {
    expect(shortRef('0f8b91d61a675a61ac017b8f947eae2bebcd2bc452058c36a8165fef2309a8d6')).toBe(
      '0f8b91d61a…09a8d6',
    );
  });

  it('leaves a short reference as it is', () => {
    expect(shortRef('tkt_zbwb9347v3vc')).toBe('tkt_zbwb9347v3vc');
  });
});
