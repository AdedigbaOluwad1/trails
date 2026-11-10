import { bytesToHex, isHex } from './bytes';

export const ENCODING_VERSION = 1;
export const SUPPORTED_ENCODING_VERSIONS: readonly number[] = [1];
export const ZERO_HASH = '0'.repeat(64);

const encoder = new TextEncoder();

export class CanonicalEncodingError extends Error {
  constructor(
    readonly path: string,
    message: string,
  ) {
    super(`${message} at ${path}`);
    this.name = 'CanonicalEncodingError';
  }
}

export function isSupportedEncodingVersion(version: unknown): version is number {
  return typeof version === 'number' && SUPPORTED_ENCODING_VERSIONS.includes(version);
}

export function isSha256Hex(value: unknown): value is string {
  return isHex(value, 32);
}

function isPlainObject(value: object): value is Record<string, unknown> {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function encode(value: unknown, path: string): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new CanonicalEncodingError(path, 'Non-finite number');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item, index) => encode(item, `${path}[${index}]`)).join(',')}]`;
  }
  if (typeof value === 'object' && isPlainObject(value)) {
    const parts: string[] = [];
    for (const key of Object.keys(value).sort()) {
      const item = value[key];
      if (item === undefined) continue;
      parts.push(`${JSON.stringify(key)}:${encode(item, `${path}.${key}`)}`);
    }
    return `{${parts.join(',')}}`;
  }
  throw new CanonicalEncodingError(path, `Unsupported value of type ${typeof value}`);
}

export function canonicalJson(value: unknown): string {
  return encode(value, '$');
}

export async function sha256Bytes(bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)));
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  return bytesToHex(await sha256Bytes(typeof input === 'string' ? encoder.encode(input) : input));
}

export function hashValue(value: unknown): Promise<string> {
  return sha256Hex(canonicalJson(value));
}
