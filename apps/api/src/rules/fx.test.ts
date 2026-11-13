import { describe, expect, it } from 'vitest';
import { fxRateMissing, toBaseMinor } from './fx';

describe('toBaseMinor', () => {
  it('keeps naira amounts as they are, with or without rates', () => {
    expect(toBaseMinor(1_250_000, 'NGN', {})).toBe(1_250_000);
    expect(toBaseMinor(1_250_000, 'NGN', { USD: 150_000 })).toBe(1_250_000);
  });

  it('converts a foreign amount with the configured kobo per major unit', () => {
    expect(toBaseMinor(10_000, 'USD', { USD: 150_000 })).toBe(15_000_000);
    expect(toBaseMinor(1, 'GBP', { GBP: 190_000 })).toBe(1_900);
    expect(toBaseMinor(333, 'EUR', { EUR: 165_555 })).toBe(551_298);
  });

  it('rounds to a whole kobo', () => {
    expect(toBaseMinor(1, 'USD', { USD: 150_001 })).toBe(1_500);
    expect(toBaseMinor(3, 'USD', { USD: 150_050 })).toBe(4_502);
  });

  it('returns null when the rate is missing or unusable', () => {
    expect(toBaseMinor(100, 'USD', {})).toBeNull();
    expect(toBaseMinor(100, 'USD', { GBP: 190_000 })).toBeNull();
    expect(toBaseMinor(100, 'USD', { USD: 0 })).toBeNull();
    expect(toBaseMinor(100, 'USD', { USD: 1.5 })).toBeNull();
    expect(toBaseMinor(1.5, 'USD', { USD: 150_000 })).toBeNull();
  });
});

describe('fxRateMissing', () => {
  it('is never missing for naira', () => {
    expect(fxRateMissing('NGN', {})).toBe(false);
  });

  it('is missing for a foreign currency without a positive integer rate', () => {
    expect(fxRateMissing('USD', {})).toBe(true);
    expect(fxRateMissing('USD', { USD: -5 })).toBe(true);
    expect(fxRateMissing('USD', { USD: 150_000 })).toBe(false);
  });
});
