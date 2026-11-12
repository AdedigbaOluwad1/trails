import { BASE_CURRENCY, type Currency } from '@trails/shared';

export type FxRateTable = Partial<Record<string, number>>;

export function fxRateFor(currency: Currency, rates: FxRateTable): number | null {
  if (currency === BASE_CURRENCY) return 100;
  const rate = rates[currency];
  return typeof rate === 'number' && Number.isSafeInteger(rate) && rate > 0 ? rate : null;
}

export function fxRateMissing(currency: Currency, rates: FxRateTable): boolean {
  return fxRateFor(currency, rates) === null;
}

export function toBaseMinor(
  amountMinor: number,
  currency: Currency,
  rates: FxRateTable,
): number | null {
  if (!Number.isSafeInteger(amountMinor)) return null;
  if (currency === BASE_CURRENCY) return amountMinor;
  const rate = fxRateFor(currency, rates);
  if (rate === null) return null;
  return Math.round((amountMinor * rate) / 100);
}
