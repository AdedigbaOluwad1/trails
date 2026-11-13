export const CURRENCIES = ['NGN', 'USD', 'GBP', 'EUR'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const BASE_CURRENCY: Currency = 'NGN';

export const FX_CURRENCIES = ['USD', 'GBP', 'EUR'] as const satisfies readonly Currency[];
export type FxCurrency = (typeof FX_CURRENCIES)[number];

export const MINOR_UNIT_NAMES: Record<Currency, string> = {
  NGN: 'kobo',
  USD: 'cents',
  GBP: 'pence',
  EUR: 'cents',
};

export const CURRENCY_SYMBOLS: Record<Currency, string> = {
  NGN: '₦',
  USD: '$',
  GBP: '£',
  EUR: '€',
};

const MINOR_PER_MAJOR = 100;
const KOBO_PER_NAIRA = MINOR_PER_MAJOR;

function assertMinor(minor: number): void {
  if (!Number.isSafeInteger(minor)) {
    throw new RangeError(`amount_minor must be a safe integer, received ${minor}`);
  }
}

export function isCurrency(value: unknown): value is Currency {
  return typeof value === 'string' && (CURRENCIES as readonly string[]).includes(value);
}

export function nairaToMinor(naira: number): number {
  if (!Number.isFinite(naira)) {
    throw new RangeError(`naira must be a finite number, received ${naira}`);
  }
  const minor = Math.round(Number((Math.abs(naira) * KOBO_PER_NAIRA).toPrecision(15)));
  return naira < 0 ? -minor : minor;
}

export function minorToNaira(minor: number): number {
  assertMinor(minor);
  return minor / KOBO_PER_NAIRA;
}

export function formatMoney(amountMinor: number, currency: Currency): string {
  assertMinor(amountMinor);
  const negative = amountMinor < 0;
  const abs = BigInt(Math.abs(amountMinor));
  const whole = (abs / BigInt(MINOR_PER_MAJOR)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = (abs % BigInt(MINOR_PER_MAJOR)).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${CURRENCY_SYMBOLS[currency]}${whole}.${fraction}`;
}

export function formatNaira(minor: number): string {
  return formatMoney(minor, 'NGN');
}
