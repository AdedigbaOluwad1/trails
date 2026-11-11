import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, matchTotp, totpCode, totpStep } from './totp';

const RFC_SECRET = base32Encode(new TextEncoder().encode('12345678901234567890'));

describe('totp', () => {
  it('matches the RFC 6238 test vectors, truncated to six digits', async () => {
    expect(await totpCode(RFC_SECRET, totpStep(59_000))).toBe('287082');
    expect(await totpCode(RFC_SECRET, totpStep(1_111_111_109_000))).toBe('081804');
    expect(await totpCode(RFC_SECRET, totpStep(1_234_567_890_000))).toBe('005924');
  });

  it('round-trips base32', () => {
    const bytes = new Uint8Array([1, 2, 3, 250, 251, 252, 0, 9, 99]);
    expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
  });

  it('accepts a code one step either side and rejects a step already used', async () => {
    const now = 1_234_567_890_000;
    const step = totpStep(now);
    expect(await matchTotp(RFC_SECRET, '005924', now, 0)).toBe(step);
    expect(await matchTotp(RFC_SECRET, await totpCode(RFC_SECRET, step - 1), now, 0)).toBe(
      step - 1,
    );
    expect(await matchTotp(RFC_SECRET, await totpCode(RFC_SECRET, step + 1), now, 0)).toBe(
      step + 1,
    );
    expect(await matchTotp(RFC_SECRET, await totpCode(RFC_SECRET, step + 3), now, 0)).toBeNull();
    expect(await matchTotp(RFC_SECRET, '005924', now, step)).toBeNull();
  });
});
