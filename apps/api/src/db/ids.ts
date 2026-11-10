import type { IdPrefix } from '@trails/shared';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function encodeTime(ms: number): string {
  let out = '';
  let n = ms;
  for (let i = 0; i < 10; i++) {
    out = ALPHABET[n % 32] + out;
    n = Math.floor(n / 32);
  }
  return out;
}

function cryptoBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

function encodeRandom(randomBytes: (length: number) => Uint8Array): string {
  const bytes = randomBytes(16);
  let out = '';
  for (const b of bytes) out += ALPHABET[b % 32];
  return out;
}

export function newId(
  prefix: IdPrefix,
  now: number = Date.now(),
  randomBytes: (length: number) => Uint8Array = cryptoBytes,
): string {
  return `${prefix}${encodeTime(now)}${encodeRandom(randomBytes)}`;
}
