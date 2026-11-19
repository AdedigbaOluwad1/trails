import { afterEach, describe, expect, it } from 'vitest';
import {
  assertSealedEndpoint,
  checkEgress,
  configureEgress,
  deploymentMode,
  EgressError,
  isPrivateHost,
  isTenantNetworkHost,
  type EgressEnv,
} from './egress';

const ALLOWED = ['api.paystack.co', 'Gateway.Example.com'];

function reason(url: string, hosts: readonly string[] = ALLOWED) {
  try {
    checkEgress(url, hosts);
    return null;
  } catch (error) {
    return error instanceof EgressError ? error.reason : 'other';
  }
}

describe('egress allow-list', () => {
  it('accepts an https address on the allow-list, ignoring case and a trailing dot', () => {
    expect(checkEgress('https://api.paystack.co/transaction/verify/abc', ALLOWED).hostname).toBe(
      'api.paystack.co',
    );
    expect(reason('https://API.PAYSTACK.CO/x')).toBeNull();
    expect(reason('https://api.paystack.co./x')).toBeNull();
    expect(reason('https://gateway.example.com/x')).toBeNull();
    expect(reason('https://api.paystack.co:443/x')).toBeNull();
  });

  it('rejects a host that is not on the list', () => {
    expect(reason('https://evil.example/x')).toBe('not_allow_listed');
    expect(reason('https://paystack.co/x')).toBe('not_allow_listed');
    expect(reason('https://api.paystack.co.evil.example/x')).toBe('not_allow_listed');
    expect(reason('https://evil-api.paystack.co/x')).toBe('not_allow_listed');
    expect(reason('https://sub.api.paystack.co/x')).toBe('not_allow_listed');
    expect(reason('https://api.paystack.co/x', [])).toBe('not_allow_listed');
  });

  it('is not fooled by userinfo that mimics an allowed host', () => {
    expect(reason('https://api.paystack.co@evil.example/x')).toBe('credentials_in_url');
    expect(reason('https://user:pass@api.paystack.co/x')).toBe('credentials_in_url');
    expect(reason('https://evil.example\\@api.paystack.co/x')).not.toBeNull();
  });

  it.each(['http://api.paystack.co/x', 'ftp://api.paystack.co/x', 'file:///etc/passwd'])(
    'rejects the scheme in %s',
    (url) => {
      expect(reason(url)).not.toBeNull();
    },
  );

  it('rejects an unparsable address and a non-default port', () => {
    expect(reason('not a url')).toBe('invalid_url');
    expect(reason('//api.paystack.co/x')).toBe('invalid_url');
    expect(reason('https://api.paystack.co:8443/x')).toBe('port_not_allowed');
  });
});

describe('private ranges', () => {
  const allowEverything = (host: string) => [host];

  it.each([
    'https://localhost/x',
    'https://LOCALHOST/x',
    'https://service.localhost/x',
    'https://db.internal/x',
    'https://printer.local/x',
    'https://127.0.0.1/x',
    'https://127.1/x',
    'https://0.0.0.0/x',
    'https://10.0.0.5/x',
    'https://172.16.0.1/x',
    'https://172.31.255.255/x',
    'https://192.168.1.1/x',
    'https://169.254.169.254/latest/meta-data',
    'https://100.64.0.1/x',
    'https://198.18.0.1/x',
    'https://224.0.0.1/x',
    'https://255.255.255.255/x',
    'https://[::1]/x',
    'https://[::]/x',
    'https://[fe80::1]/x',
    'https://[fc00::1]/x',
    'https://[fd12:3456::1]/x',
    'https://[ff02::1]/x',
    'https://[::ffff:127.0.0.1]/x',
    'https://[::ffff:10.0.0.1]/x',
    'https://[::ffff:a9fe:a9fe]/x',
    'https://[2001:db8::1]/x',
  ])('refuses %s even when it is on the allow-list', (url) => {
    const host = new URL(url).hostname;
    expect(reason(url, allowEverything(host))).toBe('private_address');
  });

  it.each([
    'https://2130706433/x',
    'https://0x7f000001/x',
    'https://0177.0.0.1/x',
    'https://017700000001/x',
    'https://127.0.0.1./x',
    'https://[0:0:0:0:0:0:0:1]/x',
    'https://[::127.0.0.1]/x',
  ])('refuses the disguised loopback %s', (url) => {
    const host = new URL(url).hostname;
    expect(reason(url, allowEverything(host))).toBe('private_address');
  });

  it.each(['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '100.63.255.255', '100.128.0.1'])(
    'does not treat the public address %s as private',
    (host) => {
      expect(isPrivateHost(host)).toBe(false);
    },
  );

  it('treats ordinary public names as not private', () => {
    expect(isPrivateHost('api.paystack.co')).toBe(false);
    expect(isPrivateHost('localhost.example.com')).toBe(false);
  });

  it('refuses private ranges before it checks the allow-list', () => {
    expect(reason('https://10.0.0.1/x', [])).toBe('private_address');
  });
});

describe('sealed mode', () => {
  const sealed = (extra: Partial<EgressEnv> = {}) =>
    configureEgress({ TRAILS_MODE: 'sealed', ...extra });
  afterEach(() => configureEgress({}));

  it('reports the deployment mode', () => {
    expect(deploymentMode()).toBe('hosted');
    sealed();
    expect(deploymentMode()).toBe('sealed');
  });

  it('reaches allow-listed hosts on the tenant network, over http and on any port', () => {
    sealed();
    expect(reason('http://cleva-mock:8808/v1/users/u', ['cleva-mock'])).toBeNull();
    expect(reason('http://10.0.4.12:8080/x', ['10.0.4.12'])).toBeNull();
    expect(reason('https://core.bank.internal/x', ['core.bank.internal'])).toBeNull();
    expect(reason('http://192.168.1.20:11434/v1', ['192.168.1.20'])).toBeNull();
  });

  it('still needs the connection allow-list on the tenant network', () => {
    sealed();
    expect(reason('http://cleva-mock:8808/x', ['other-service'])).toBe('not_allow_listed');
  });

  it('refuses the public internet unless the host is explicitly allowed', () => {
    sealed();
    expect(reason('https://api.paystack.co/x')).toBe('outside_tenant_network');
    sealed({ SEALED_ALLOWED_HOSTS: 'api.paystack.co, other.example' });
    expect(reason('https://api.paystack.co/x')).toBeNull();
    expect(reason('http://api.paystack.co/x')).toBe('not_https');
    expect(reason('https://api.paystack.co:8443/x')).toBe('port_not_allowed');
  });

  it('never reaches metadata, link-local or multicast addresses', () => {
    sealed();
    for (const url of [
      'http://169.254.169.254/latest/meta-data',
      'http://metadata.google.internal/computeMetadata',
      'http://[fe80::1]/x',
      'http://0.0.0.0/x',
      'http://224.0.0.1/x',
    ]) {
      expect(reason(url, [new URL(url).hostname.replace(/^\[|\]$/g, '')]), url).toBe(
        'outside_tenant_network',
      );
    }
  });

  it('refuses credentials in the address', () => {
    sealed();
    expect(reason('http://user:pw@cleva-mock/x', ['cleva-mock'])).toBe('credentials_in_url');
  });

  it('checks model endpoints the same way', () => {
    expect(() => assertSealedEndpoint('https://gateway.ai.cloudflare.com/v1/x')).not.toThrow();
    sealed();
    expect(() => assertSealedEndpoint('http://ollama:11434/v1')).not.toThrow();
    expect(() => assertSealedEndpoint('https://gateway.ai.cloudflare.com/v1/x')).toThrow(
      EgressError,
    );
    expect(isTenantNetworkHost('ollama')).toBe(true);
    expect(isTenantNetworkHost('api.openai.com')).toBe(false);
  });
});
