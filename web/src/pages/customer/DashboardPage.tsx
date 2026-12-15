import { Link, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ArrowUpRight, Lock, Send, ShieldCheck, Sparkles, Wallet, Zap } from 'lucide-react';
import { listPayments } from '@/api/payments';
import { queryKeys } from '@/api/queryKeys';
import type { AccountResponse, PaymentResponse } from '@/api/types';
import { useAuth } from '@/auth/useAuth';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/misc';
import { StatusBadge } from '@/components/shared/badges';
import { CopyButton } from '@/components/shared/CopyButton';
import { MoneyText } from '@/components/shared/MoneyText';
import { PageHeader } from '@/components/shared/PageHeader';
import { PayeeName } from '@/components/shared/PayeeName';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { TimeAgo } from '@/components/shared/misc';
import { useMyAccounts } from '@/hooks/queries';
import { accountRef } from '@/lib/format';
import { currencyName, formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export default function DashboardPage() {
  const { user } = useAuth();
  const accounts = useMyAccounts();
  const recentParams = { page: 0, size: 6 };
  const recent = useQuery({
    queryKey: queryKeys.payments.list(recentParams),
    queryFn: ({ signal }) => listPayments(recentParams, signal),
  });
  const firstName = user.name.split(' ')[0] || user.username;

  return (
    <>
      <PageHeader
        title={`${greeting()}, ${firstName}`}
        documentTitle="Dashboard"
        description="Your balances update in real time as payments clear fraud screening and settle."
        actions={
          <Button asChild size="lg">
            <Link to="/app/send">
              <Send aria-hidden="true" />
              Send money
            </Link>
          </Button>
        }
      />

      <section aria-labelledby="accounts-heading" className="mb-8">
        <h2 id="accounts-heading" className="sr-only">
          Your accounts
        </h2>
        {accounts.isLoading ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {[0, 1].map((i) => (
              <Skeleton key={i} className="h-52 rounded-xl" />
            ))}
          </div>
        ) : accounts.error ? (
          <Card>
            <ErrorState error={accounts.error} onRetry={() => void accounts.refetch()} />
          </Card>
        ) : (accounts.data ?? []).length === 0 ? (
          <Card>
            <EmptyState icon={Wallet} title="No accounts yet" description="Accounts opened for you will appear here." />
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {(accounts.data ?? []).map((account, index) => (
              <AccountCard key={account.id} account={account} featured={index === 0} />
            ))}
          </div>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Recent payments</CardTitle>
              <CardDescription>Live status from the PayGuard payment saga</CardDescription>
            </div>
            <CardAction>
              <Button asChild variant="ghost" size="sm">
                <Link to="/app/payments">
                  View all <ArrowRight aria-hidden="true" />
                </Link>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="px-0 pb-2">
            {recent.isLoading ? (
              <div className="space-y-3 px-5 pb-3">
                {Array.from({ length: 4 }, (_, i) => (
                  <Skeleton key={i} className="h-12" />
                ))}
              </div>
            ) : recent.error ? (
              <ErrorState error={recent.error} onRetry={() => void recent.refetch()} compact />
            ) : (recent.data?.content ?? []).length === 0 ? (
              <EmptyState
                icon={Send}
                title="No payments yet"
                description="Send your first payment and watch it move through fraud screening in real time."
                action={
                  <Button asChild size="sm">
                    <Link to="/app/send">Send money</Link>
                  </Button>
                }
                compact
              />
            ) : (
              <RecentPaymentsList payments={recent.data?.content ?? []} />
            )}
          </CardContent>
        </Card>

        <ProtectionCard />
      </div>
    </>
  );
}

function AccountCard({ account, featured }: { account: AccountResponse; featured: boolean }) {
  const frozen = account.status !== 'ACTIVE';
  return (
    <Card
      className={cn(
        'relative gap-0 overflow-hidden p-5',
        featured &&
          'border-transparent bg-linear-to-br from-indigo-600 via-indigo-600 to-violet-700 text-white shadow-lg shadow-indigo-600/20 dark:from-indigo-500 dark:via-indigo-600 dark:to-violet-700',
      )}
    >
      {featured ? (
        <div
          className="pointer-events-none absolute -top-16 -right-16 size-48 rounded-full bg-white/10 blur-2xl"
          aria-hidden="true"
        />
      ) : null}
      <div className="flex items-center justify-between gap-2">
        <span className={cn('text-xs font-medium', featured ? 'text-indigo-100' : 'text-muted-foreground')}>
          {account.currency} · {currencyName(account.currency)}
        </span>
        {frozen ? (
          <Badge tone="danger">
            <Lock aria-hidden="true" />
            {account.status}
          </Badge>
        ) : (
          <span
            className={cn(
              'rounded-md px-2 py-0.5 text-[11px] font-medium',
              featured ? 'bg-white/15 text-white' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-400/10 dark:text-emerald-300',
            )}
          >
            Active
          </span>
        )}
      </div>

      <p className={cn('mt-5 text-xs', featured ? 'text-indigo-100' : 'text-muted-foreground')}>Available balance</p>
      <p className="mt-1 text-3xl font-semibold tracking-tight tabular-nums" aria-live="polite">
        {formatMoney(account.availableMinor, account.currency)}
      </p>

      <dl className={cn('mt-5 grid grid-cols-2 gap-4 border-t pt-4 text-sm', featured ? 'border-white/15' : '')}>
        <div>
          <dt className={cn('text-xs', featured ? 'text-indigo-100' : 'text-muted-foreground')}>On hold</dt>
          <dd className="mt-0.5 font-medium tabular-nums">
            <MoneyText minor={account.heldMinor} currency={account.currency} />
          </dd>
        </div>
        <div>
          <dt className={cn('text-xs', featured ? 'text-indigo-100' : 'text-muted-foreground')}>Ledger balance</dt>
          <dd className="mt-0.5 font-medium tabular-nums">
            <MoneyText minor={account.ledgerBalanceMinor} currency={account.currency} />
          </dd>
        </div>
      </dl>

      <div className="mt-4 flex items-center justify-between gap-2">
        <span className={cn('inline-flex items-center gap-1 font-mono text-xs', featured ? 'text-indigo-100' : 'text-muted-foreground')}>
          {accountRef(account)}
          <CopyButton
            value={account.accountNumber || account.id}
            label="Copy account number"
            className={featured ? 'text-indigo-100 hover:bg-white/15 hover:text-white' : undefined}
          />
        </span>
        <Link
          to={`/app/send?from=${account.accountNumber || account.id}`}
          className={cn(
            'inline-flex items-center gap-1 rounded-sm text-xs font-medium focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none',
            featured ? 'text-white hover:text-indigo-100' : 'text-primary hover:underline',
          )}
        >
          Send from this account <ArrowUpRight className="size-3.5" aria-hidden="true" />
        </Link>
      </div>
    </Card>
  );
}

function RecentPaymentsList({ payments }: { payments: PaymentResponse[] }) {
  const navigate = useNavigate();
  return (
    <ul className="divide-y">
      {payments.map((payment) => (
        <li key={payment.id}>
          <button
            type="button"
            onClick={() => navigate(`/app/payments/${payment.id}`)}
            className="flex w-full items-center gap-4 px-5 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:bg-muted/60 focus-visible:outline-none"
          >
            <PayeeName accountId={payment.toAccountId} merchantCategory={payment.merchantCategory} className="min-w-0 flex-1" />
            <div className="hidden min-w-0 flex-1 md:block">
              <p className="truncate text-sm text-muted-foreground">{payment.description || '—'}</p>
              <p className="text-xs text-muted-foreground">
                <TimeAgo value={payment.createdAt} />
              </p>
            </div>
            <div className="flex flex-col items-end gap-1">
              <MoneyText minor={payment.amountMinor} currency={payment.currency} direction="debit" className="text-sm font-semibold" />
              <StatusBadge status={payment.status} />
            </div>
          </button>
        </li>
      ))}
    </ul>
  );
}

function ProtectionCard() {
  const steps = [
    { icon: Lock, title: 'Funds reserved', text: 'A hold is placed on your balance; nothing moves yet.' },
    { icon: Zap, title: 'Real-time screening', text: 'An ML model plus rules score the payment in milliseconds.' },
    { icon: ShieldCheck, title: 'Settled or reviewed', text: 'Low risk settles instantly; unusual payments go to an analyst.' },
  ];
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" aria-hidden="true" />
            How PayGuard protects you
          </CardTitle>
          <CardDescription>Every payment runs through the same saga</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <ol className="space-y-4">
          {steps.map((step, index) => (
            <li key={step.title} className="flex gap-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
                <step.icon className="size-4" aria-hidden="true" />
              </span>
              <div>
                <p className="text-sm font-medium">
                  {index + 1}. {step.title}
                </p>
                <p className="text-xs text-muted-foreground">{step.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
