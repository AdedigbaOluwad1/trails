export type EgressReason =
  | 'invalid_url'
  | 'not_https'
  | 'credentials_in_url'
  | 'port_not_allowed'
  | 'private_address'
  | 'not_allow_listed'
  | 'outside_tenant_network';

export class EgressError extends Error {
  constructor(
    readonly reason: EgressReason,
    message: string,
  ) {
    super(message);
    this.name = 'EgressError';
  }
}

const PRIVATE_NAME_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home', '.corp'];

function ipv4Octets(host: string): number[] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return null;
  const octets = match.slice(1).map(Number);
  return octets.every((n) => n <= 255) ? octets : null;
}

function isPrivateIpv4(octets: number[]): boolean {
  const [a = 0, b = 0, c = 0] = octets;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function ipv6Groups(host: string): number[] | null {
  const inner = host.replace(/^\[|\]$/g, '');
  if (!inner.includes(':')) return null;
  const tail = /^(.*:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(inner);
  let text = inner;
  if (tail) {
    const octets = ipv4Octets(tail[2] ?? '');
    if (!octets) return null;
    const high = ((octets[0] ?? 0) << 8) | (octets[1] ?? 0);
    const low = ((octets[2] ?? 0) << 8) | (octets[3] ?? 0);
    text = `${tail[1]}${high.toString(16)}:${low.toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 0) return null;
  const parts = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  if (parts.length !== 8) return null;
  const groups = parts.map((part) => (/^[0-9a-f]{1,4}$/i.test(part) ? parseInt(part, 16) : NaN));
  return groups.some(Number.isNaN) ? null : groups;
}

function isPrivateIpv6(groups: number[]): boolean {
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = groups;
  const allZeroHead = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;
  if (allZeroHead && g5 === 0 && g6 === 0 && (g7 === 0 || g7 === 1)) return true;
  if (allZeroHead && (g5 === 0xffff || g5 === 0)) {
    return isPrivateIpv4([g6 >> 8, g6 & 255, g7 >> 8, g7 & 255]);
  }
  if (g0 === 0x64 && g1 === 0xff9b) {
    return isPrivateIpv4([g6 >> 8, g6 & 255, g7 >> 8, g7 & 255]);
  }
  return (
    (g0 & 0xfe00) === 0xfc00 ||
    (g0 & 0xffc0) === 0xfe80 ||
    (g0 & 0xffc0) === 0xfec0 ||
    (g0 & 0xff00) === 0xff00 ||
    (g0 === 0x2001 && g1 === 0xdb8)
  );
}

let localEgress = false;
let sealed = false;
let sealedAllowed: string[] = [];
const LOCAL_NAMES = new Set(['localhost', '127.0.0.1']);

export type DeploymentMode = 'hosted' | 'sealed';

export interface EgressEnv {
  AUTH_MODE?: string;
  ALLOW_LOCAL_EGRESS?: string;
  TRAILS_MODE?: string;
  SEALED_ALLOWED_HOSTS?: string;
}

export function configureEgress(env: EgressEnv) {
  localEgress = env.AUTH_MODE === 'dev' && env.ALLOW_LOCAL_EGRESS === 'true';
  sealed = env.TRAILS_MODE === 'sealed';
  sealedAllowed = (env.SEALED_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((host) => normaliseHost(host.trim()))
    .filter(Boolean);
}

export function deploymentMode(): DeploymentMode {
  return sealed ? 'sealed' : 'hosted';
}

const NEVER_REACHABLE_SUFFIXES = ['metadata.google.internal'];

function neverReachable(host: string): boolean {
  if (NEVER_REACHABLE_SUFFIXES.some((name) => host === name)) return true;
  const v4 = ipv4Octets(host);
  if (v4) {
    const [a = 0, b = 0] = v4;
    return a === 0 || (a === 169 && b === 254) || a >= 224;
  }
  const v6 = ipv6Groups(host);
  if (v6) {
    const g0 = v6[0] ?? 0;
    return (g0 & 0xffc0) === 0xfe80 || (g0 & 0xff00) === 0xff00;
  }
  return false;
}

export function isTenantNetworkHost(rawHost: string): boolean {
  const host = normaliseHost(rawHost.replace(/^\[|\]$/g, ''));
  if (host === '' || neverReachable(host)) return false;
  if (!host.includes('.') && !host.includes(':') && /^[a-z0-9-]+$/.test(host)) return true;
  return isPrivateHost(host);
}

function sealedHostAllowed(host: string): { allowed: boolean; internal: boolean } {
  const internal = isTenantNetworkHost(host);
  return { allowed: internal || sealedAllowed.includes(host), internal };
}

export function assertSealedEndpoint(rawUrl: string) {
  if (!sealed) return;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new EgressError('invalid_url', 'The address is not a valid URL.');
  }
  if (!sealedHostAllowed(normaliseHost(url.hostname)).allowed) {
    throw new EgressError(
      'outside_tenant_network',
      `${url.hostname} is outside the tenant network, and this deployment is sealed.`,
    );
  }
}

export function isPrivateHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/\.$/, '');
  if (localEgress && LOCAL_NAMES.has(host)) return false;
  if (host === '' || host === 'localhost') return true;
  if (PRIVATE_NAME_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  const v4 = ipv4Octets(host);
  if (v4) return isPrivateIpv4(v4);
  const v6 = ipv6Groups(host);
  if (v6) return isPrivateIpv6(v6);
  if (host.includes(':') || /^[\d.x]+$/i.test(host)) return true;
  return false;
}

export function normaliseHost(host: string): string {
  return host.toLowerCase().replace(/\.$/, '');
}

export function checkEgress(rawUrl: string, allowedHosts: readonly string[]): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new EgressError('invalid_url', 'The address is not a valid URL.');
  }
  if (sealed) return checkSealedEgress(url, allowedHosts);
  const local = localEgress && LOCAL_NAMES.has(normaliseHost(url.hostname));
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new EgressError('not_https', 'Only https addresses can be called.');
  }
  if (url.username !== '' || url.password !== '') {
    throw new EgressError('credentials_in_url', 'The address must not contain credentials.');
  }
  if (!local && url.port !== '' && url.port !== '443') {
    throw new EgressError('port_not_allowed', 'Only the default https port can be called.');
  }
  const host = normaliseHost(url.hostname);
  if (isPrivateHost(host)) {
    throw new EgressError('private_address', 'Private and local addresses cannot be called.');
  }
  const allowed = allowedHosts.map(normaliseHost);
  if (!allowed.includes(host)) {
    throw new EgressError('not_allow_listed', `${host} is not on this connection's allow-list.`);
  }
  return url;
}

function checkSealedEgress(url: URL, allowedHosts: readonly string[]): URL {
  const host = normaliseHost(url.hostname);
  const { allowed, internal } = sealedHostAllowed(host);
  if (!allowed) {
    throw new EgressError(
      'outside_tenant_network',
      `${host} is outside the tenant network, and this deployment is sealed.`,
    );
  }
  if (url.protocol !== 'https:' && !(internal && url.protocol === 'http:')) {
    throw new EgressError(
      'not_https',
      'Only https addresses can be called outside the tenant network.',
    );
  }
  if (url.username !== '' || url.password !== '') {
    throw new EgressError('credentials_in_url', 'The address must not contain credentials.');
  }
  if (!internal && url.port !== '' && url.port !== '443') {
    throw new EgressError('port_not_allowed', 'Only the default https port can be called.');
  }
  if (!allowedHosts.map(normaliseHost).includes(host)) {
    throw new EgressError('not_allow_listed', `${host} is not on this connection's allow-list.`);
  }
  return url;
}
