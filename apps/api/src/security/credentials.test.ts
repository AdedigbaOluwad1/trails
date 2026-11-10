import { describe, expect, it } from 'vitest';
import { credentialHeaders } from './credentials';

describe('credentialHeaders', () => {
  it('builds a bearer header', () => {
    expect(credentialHeaders('bearer', 'tok', null)).toEqual({ authorization: 'Bearer tok' });
  });

  it('builds a basic header from user:password', () => {
    expect(credentialHeaders('basic', 'user:pass', null)).toEqual({
      authorization: `Basic ${btoa('user:pass')}`,
    });
  });

  it('builds a custom header key', () => {
    expect(credentialHeaders('api_key_header', 'k', 'X-Api-Key')).toEqual({ 'x-api-key': 'k' });
    expect(credentialHeaders('api_key_header', 'k', null)).toEqual({});
  });

  it('sends nothing without a secret or for none', () => {
    expect(credentialHeaders('bearer', null, null)).toEqual({});
    expect(credentialHeaders('none', 'tok', null)).toEqual({});
  });
});
