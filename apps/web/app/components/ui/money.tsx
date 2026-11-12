import { BASE_CURRENCY, formatMoney, type Currency } from '@trails/shared';
import { cn } from '~/lib/cn';

interface MoneyProps {
  minor: number;
  currency?: Currency;
  className?: string;
}

export function Money({ minor, currency = BASE_CURRENCY, className }: MoneyProps) {
  return (
    <span className={cn('tabular whitespace-nowrap', className)}>
      {formatMoney(minor, currency)}
    </span>
  );
}
