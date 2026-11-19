import { describe, expect, it } from 'vitest';
import { inertText, LINK_REMOVED } from './model-text';

describe('inertText', () => {
  it.each([
    'Claim it at https://evil.example/claim now.',
    'Visit http://10.0.0.1:8080/admin',
    'Go to www.refund-portal.com',
    'Email mailto:refunds@evil.example',
    'See [your refund](https://evil.example/x)',
    'Open javascript://alert(1)',
    'Pay at paystack-refunds.com/claim',
    'Check bit.ly/abc123',
  ])('removes the link in %s', (text) => {
    const out = inertText(text);
    expect(out).toContain(LINK_REMOVED);
    expect(out).not.toMatch(/https?:|www\.|mailto:|javascript:|\.com|\.ly/);
  });

  it('keeps ordinary sentences, amounts and references as they are', () => {
    const text = 'We reversed ₦5,000.00 for REF-1001 at 14:02, e.g. as policy 2.3 says.';
    expect(inertText(text)).toBe(text);
  });

  it('passes null through', () => {
    expect(inertText(null)).toBeNull();
  });
});
