import { Store, User } from 'lucide-react';
import { Skeleton } from '@/components/ui/misc';
import { usePayeeName, usePublicAccount } from '@/hooks/queries';
import { accountRef, maskAccountId } from '@/lib/format';
import { mccLabel } from '@/lib/labels';
import { cn } from '@/lib/utils';

interface PayeeNameProps {
  accountId: string;
  /** Payment-level MCC (known even when the payee lookup fails). */
  merchantCategory?: string | null;
  showCategory?: boolean;
  className?: string;
}

/** Account number (PG-000-01-IN) from the masked public lookup; the masked account id until it loads. */
export function AccountNumberText({ accountId }: { accountId: string }) {
  const account = usePublicAccount(accountId);
  return <>{accountRef(account.data ?? { id: accountId })}</>;
}

/** Resolves an account id to a friendly payee name with a merchant/person icon. */
export function PayeeName({ accountId, merchantCategory, showCategory = true, className }: PayeeNameProps) {
  const payee = usePayeeName(accountId);
  const mcc = merchantCategory ?? payee.merchantCategory;
  const isMerchant = !!mcc || payee.type === 'MERCHANT';
  const Icon = isMerchant ? Store : User;

  return (
    <span className={cn('inline-flex min-w-0 items-center gap-2.5', className)}>
      <span
        className={cn(
          'flex size-8 shrink-0 items-center justify-center rounded-lg',
          isMerchant
            ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-400/10 dark:text-indigo-300'
            : 'bg-slate-100 text-slate-600 dark:bg-slate-400/10 dark:text-slate-300',
        )}
        aria-hidden="true"
      >
        <Icon className="size-4" />
      </span>
      <span className="min-w-0">
        {payee.isLoading ? (
          <Skeleton className="h-4 w-28" />
        ) : (
          <span className="block truncate text-sm font-medium">{payee.name ?? maskAccountId(accountId)}</span>
        )}
        {showCategory ? (
          <span className="block truncate text-xs text-muted-foreground">
            {isMerchant ? mccLabel(mcc) : 'Person to person'}
            {payee.accountNumber ? <span className="font-mono"> · {payee.accountNumber}</span> : null}
          </span>
        ) : null}
      </span>
    </span>
  );
}
