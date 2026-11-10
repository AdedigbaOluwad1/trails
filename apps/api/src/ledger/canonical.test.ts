import { describe, expect, it } from 'vitest';
import { bytesToHex, hexToBytes } from './bytes';
import {
  CanonicalEncodingError,
  ENCODING_VERSION,
  ZERO_HASH,
  canonicalJson,
  hashValue,
  isSha256Hex,
  isSupportedEncodingVersion,
  sha256Hex,
} from './canonical';

describe('canonicalJson', () => {
  it('sorts keys at every depth and writes no whitespace', () => {
    const value = {
      b: [1, 2, { z: null, a: 'é' }],
      a: { y: true, x: 1.5 },
      c: 'line\n"q"',
    };
    expect(canonicalJson(value)).toBe(
      '{"a":{"x":1.5,"y":true},"b":[1,2,{"a":"é","z":null}],"c":"line\\n\\"q\\""}',
    );
  });

  it('gives the same text whatever order the keys were written in', () => {
    expect(canonicalJson({ a: 1, b: { c: 2, d: 3 } })).toBe(
      canonicalJson({ b: { d: 3, c: 2 }, a: 1 }),
    );
  });

  it('keeps array order', () => {
    expect(canonicalJson([3, 1, 2])).toBe('[3,1,2]');
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]));
  });

  it('drops undefined properties and keeps nulls', () => {
    expect(canonicalJson({ a: undefined, b: null })).toBe('{"b":null}');
  });

  it('writes scalars the same way every time', () => {
    expect(canonicalJson(null)).toBe('null');
    expect(canonicalJson(-0)).toBe('0');
    expect(canonicalJson(1767225600000)).toBe('1767225600000');
    expect(canonicalJson('')).toBe('""');
    expect(canonicalJson(false)).toBe('false');
  });

  it('refuses values that have no single encoding', () => {
    expect(() => canonicalJson(Number.NaN)).toThrow(CanonicalEncodingError);
    expect(() => canonicalJson({ a: Number.POSITIVE_INFINITY })).toThrow(/\$\.a/);
    expect(() => canonicalJson([undefined])).toThrow(/\$\[0\]/);
    expect(() => canonicalJson(10n)).toThrow(CanonicalEncodingError);
    expect(() => canonicalJson(new Date(0))).toThrow(CanonicalEncodingError);
    expect(() => canonicalJson(new Map())).toThrow(CanonicalEncodingError);
    expect(() => canonicalJson(() => 1)).toThrow(CanonicalEncodingError);
  });
});

describe('sha256Hex', () => {
  it('matches the published vectors', async () => {
    expect(await sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(await sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('hashes bytes and text the same way', async () => {
    expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe(await sha256Hex('abc'));
  });
});

describe('hashValue', () => {
  it('matches a vector computed outside this codebase', async () => {
    const value = {
      b: [1, 2, { z: null, a: 'é' }],
      a: { y: true, x: 1.5 },
      c: 'line\n"q"',
    };
    expect(await hashValue(value)).toBe(
      'a28a9c686d506950f0712e2b1af36a9283ad0b34ce53ae7c26f7f1bc06361355',
    );
    expect(await hashValue({})).toBe(
      '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a',
    );
  });

  it('changes when any value changes', async () => {
    const base = await hashValue({ amount_minor: 250000, status: 'failed' });
    expect(await hashValue({ amount_minor: 250001, status: 'failed' })).not.toBe(base);
    expect(await hashValue({ amount_minor: 250000, status: 'Failed' })).not.toBe(base);
    expect(await hashValue({ amount_minor: '250000', status: 'failed' })).not.toBe(base);
  });
});

describe('encoding constants', () => {
  it('recognises the supported version only', () => {
    expect(isSupportedEncodingVersion(ENCODING_VERSION)).toBe(true);
    expect(isSupportedEncodingVersion(0)).toBe(false);
    expect(isSupportedEncodingVersion(2)).toBe(false);
    expect(isSupportedEncodingVersion('1')).toBe(false);
  });

  it('recognises a lowercase SHA-256 digest only', () => {
    expect(isSha256Hex(ZERO_HASH)).toBe(true);
    expect(isSha256Hex(ZERO_HASH.slice(1))).toBe(false);
    expect(isSha256Hex('G'.repeat(64))).toBe(false);
    expect(isSha256Hex('A'.repeat(64))).toBe(false);
    expect(isSha256Hex(null)).toBe(false);
  });
});

describe('hex helpers', () => {
  it('round-trips bytes', () => {
    const bytes = new Uint8Array([0, 1, 15, 16, 255]);
    expect(bytesToHex(bytes)).toBe('00010f10ff');
    expect(hexToBytes('00010f10ff')).toEqual(bytes);
  });

  it('refuses malformed hex', () => {
    expect(() => hexToBytes('abc')).toThrow(TypeError);
    expect(() => hexToBytes('zz')).toThrow(TypeError);
    expect(() => hexToBytes('AB')).toThrow(TypeError);
  });
});
