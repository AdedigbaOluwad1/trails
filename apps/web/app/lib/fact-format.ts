import { formatMoney, type Currency } from '@trails/shared';
import type { TraceFact } from '~/api/generated/model';
import { formatAbsolute } from './format';

const SNAKE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

export function humanize(value: string): string {
  if (!SNAKE.test(value)) return value;
  const words = value.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function formatFact(fact: TraceFact, currency: Currency): string {
  const { value } = fact;
  if (value === null) return 'Not given';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (fact.kind === 'money_minor' && typeof value === 'number') {
    return formatMoney(value, currency);
  }
  if (fact.kind === 'timestamp') {
    const at = typeof value === 'number' ? value : Date.parse(value);
    return Number.isFinite(at) ? formatAbsolute(at) : String(value);
  }
  if (typeof value === 'number') return value.toLocaleString('en-NG');
  if (fact.masked || fact.kind === 'identifier') return value;
  return humanize(value);
}
