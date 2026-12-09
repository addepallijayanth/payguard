import { formatMoney, type FormatMoneyOptions } from '@/lib/money';
import { cn } from '@/lib/utils';

interface MoneyTextProps extends FormatMoneyOptions {
  minor: number | null | undefined;
  currency: string;
  /** Colour credits emerald and debits default; "debit" renders a leading minus. */
  direction?: 'credit' | 'debit';
  className?: string;
}

/** Money with tabular numerals so columns of amounts line up. */
export function MoneyText({ minor, currency, direction, className, ...options }: MoneyTextProps) {
  const value = minor === null || minor === undefined ? minor : direction === 'debit' ? -Math.abs(minor) : minor;
  const text = formatMoney(value, currency, { ...options, signed: options.signed ?? direction === 'credit' });
  return (
    <span
      className={cn(
        'tabular-nums whitespace-nowrap',
        direction === 'credit' && 'text-emerald-600 dark:text-emerald-400',
        className,
      )}
    >
      {text}
    </span>
  );
}
