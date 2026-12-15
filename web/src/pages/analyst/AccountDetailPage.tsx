import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { z } from 'zod';
import { ArrowDownLeft, ArrowUpRight, Banknote, Lock, LockOpen, Plus, Scale, Wallet } from 'lucide-react';
import { depositToAccount, freezeAccount, getAccount, getHolds, getLedger, unfreezeAccount } from '@/api/accounts';
import { listPayments } from '@/api/payments';
import { queryKeys } from '@/api/queryKeys';
import type { AccountResponse, Hold, LedgerEntry, PaymentResponse } from '@/api/types';
import { useAuth } from '@/auth/useAuth';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/misc';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { RiskBadge, StatusBadge } from '@/components/shared/badges';
import { CopyButton } from '@/components/shared/CopyButton';
import { DataTable, Pagination, type Column } from '@/components/shared/DataTable';
import { KpiCard } from '@/components/shared/KpiCard';
import { MoneyText } from '@/components/shared/MoneyText';
import { PageHeader } from '@/components/shared/PageHeader';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { useAccountByNumber } from '@/hooks/queries';
import { formatDateTime, humanize, shortId } from '@/lib/format';
import { mccLabel } from '@/lib/labels';
import { amountPattern, canonicalAmount, currencyName, formatMoney, normalizeAmountInput, parseAmountToMinor } from '@/lib/money';
import { accountIdFromState, cn, isAccountNumber, type AccountLinkState } from '@/lib/utils';

export default function AccountDetailPage() {
  // The address normally holds the account number (PG-000-01-IN); the APIs need the internal id, which
  // comes from the link's router state and/or the number lookup. An id in the address still works.
  const { accountId: ref = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const byNumber = isAccountNumber(ref);
  const lookup = useAccountByNumber(ref, byNumber);
  const accountId = byNumber ? (lookup.data?.id ?? accountIdFromState(location.state) ?? '') : ref;
  const account = useQuery({
    queryKey: queryKeys.accounts.detail(accountId),
    queryFn: ({ signal }) => getAccount(accountId, signal),
    enabled: accountId !== '',
  });

  // Show the account number in the address bar, not the id (or a lower-case number).
  const canonical = account.data?.accountNumber;
  useEffect(() => {
    if (!canonical || canonical === ref) return;
    const state: AccountLinkState = { accountId };
    navigate({ pathname: `/analyst/accounts/${canonical}`, search: location.search }, { replace: true, state });
  }, [canonical, ref, accountId, location.search, navigate]);

  if (account.isLoading || (accountId === '' && lookup.isLoading)) {
    return (
      <>
        <PageHeader title="Account" back={{ to: '/analyst/accounts', label: 'Accounts' }} />
        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-28 rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-96 rounded-xl" />
      </>
    );
  }
  if (account.error || !account.data) {
    const unresolved = accountId === '';
    return (
      <>
        <PageHeader title="Account" back={{ to: '/analyst/accounts', label: 'Accounts' }} />
        <Card>
          <ErrorState
            error={unresolved ? lookup.error : account.error}
            title="We couldn't load this account"
            onRetry={() => void (unresolved ? lookup.refetch() : account.refetch())}
          />
        </Card>
      </>
    );
  }
  return <AccountDetail account={account.data} />;
}

function AccountDetail({ account }: { account: AccountResponse }) {
  const { hasRole, hasAnyRole } = useAuth();
  const queryClient = useQueryClient();
  const [confirmFreeze, setConfirmFreeze] = useState(false);
  const [depositOpen, setDepositOpen] = useState(false);
  const frozen = account.status === 'FROZEN';
  const canFreeze = hasAnyRole(['ANALYST', 'ADMIN']) && account.type !== 'SYSTEM';

  const freeze = useMutation({
    mutationFn: () => (frozen ? unfreezeAccount(account.id) : freezeAccount(account.id)),
    onSuccess: () => {
      toast.success(frozen ? 'Account unfrozen' : 'Account frozen', {
        description: frozen ? 'Payments can flow again.' : 'New payments from or to this account will fail with ACCOUNT_NOT_ACTIVE.',
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.accounts.all });
    },
  });

  return (
    <>
      <PageHeader
        back={{ to: '/analyst/accounts', label: 'Accounts' }}
        documentTitle={`Account ${account.accountNumber || shortId(account.id)}`}
        eyebrow={
          <>
            <Badge tone={account.type === 'MERCHANT' ? 'primary' : account.type === 'SYSTEM' ? 'neutral' : 'info'}>{account.type}</Badge>
            <Badge tone={account.status === 'ACTIVE' ? 'success' : 'danger'}>
              {frozen ? <Lock aria-hidden="true" /> : null}
              {account.status}
            </Badge>
            <span className="text-xs text-muted-foreground">
              {account.currency} · {currencyName(account.currency)}
              {account.merchantCategory ? ` · ${account.merchantCategory} ${mccLabel(account.merchantCategory)}` : ''}
            </span>
          </>
        }
        title={account.ownerName ?? account.ownerId}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            {account.accountNumber ? (
              <>
                <span className="inline-flex items-center gap-0.5 font-mono text-xs font-medium text-foreground">
                  {account.accountNumber}
                  <CopyButton value={account.accountNumber} label="Copy account number" />
                </span>
                ·
              </>
            ) : null}
            @{account.ownerId}
            {account.email ? <> · {account.email}</> : null} · opened {formatDateTime(account.createdAt)}
          </span>
        }
        actions={
          <>
            {hasRole('ADMIN') ? (
              <Button variant="outline" onClick={() => setDepositOpen(true)} disabled={frozen}>
                <Plus aria-hidden="true" /> Deposit
              </Button>
            ) : null}
            {canFreeze ? (
              <Button variant={frozen ? 'outline' : 'destructive'} onClick={() => setConfirmFreeze(true)} loading={freeze.isPending}>
                {frozen ? <LockOpen aria-hidden="true" /> : <Lock aria-hidden="true" />}
                {frozen ? 'Unfreeze' : 'Freeze'}
              </Button>
            ) : null}
          </>
        }
      />

      <section className="mb-6 grid gap-4 sm:grid-cols-3" aria-label="Balances">
        <KpiCard label="Available" icon={Wallet} tone="success" value={formatMoney(account.availableMinor, account.currency)} hint="Spendable now" />
        <KpiCard label="On hold" icon={Lock} tone="warning" value={formatMoney(account.heldMinor, account.currency)} hint="Reserved by in-flight payments" />
        <KpiCard
          label="Ledger balance"
          icon={Scale}
          tone="primary"
          value={formatMoney(account.ledgerBalanceMinor, account.currency)}
          hint="Available + held, from double-entry postings"
        />
      </section>

      <Tabs defaultValue="ledger">
        <TabsList>
          <TabsTrigger value="ledger">Ledger</TabsTrigger>
          <TabsTrigger value="holds">Holds</TabsTrigger>
          <TabsTrigger value="payments">Payments</TabsTrigger>
        </TabsList>
        <TabsContent value="ledger">
          <LedgerTable accountId={account.id} />
        </TabsContent>
        <TabsContent value="holds">
          <HoldsTable accountId={account.id} />
        </TabsContent>
        <TabsContent value="payments">
          <AccountPayments accountId={account.id} />
        </TabsContent>
      </Tabs>

      <AlertDialog open={confirmFreeze} onOpenChange={setConfirmFreeze}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{frozen ? 'Unfreeze this account?' : 'Freeze this account?'}</AlertDialogTitle>
            <AlertDialogDescription>
              {frozen
                ? `Payments from and to ${account.ownerName ?? account.ownerId}'s ${account.currency} account will be allowed again.`
                : `New payments from or to ${account.ownerName ?? account.ownerId}'s ${account.currency} account will be rejected until it is unfrozen. In-flight holds are not affected.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant={frozen ? 'default' : 'destructive'} onClick={() => freeze.mutate()}>
              {frozen ? 'Unfreeze' : 'Freeze account'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {hasRole('ADMIN') ? <DepositDialog account={account} open={depositOpen} onOpenChange={setDepositOpen} /> : null}
    </>
  );
}

function LedgerTable({ accountId }: { accountId: string }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const page = Math.max(0, Number(params.get('page') ?? 0) || 0);
  const size = Number(params.get('size') ?? 20) || 20;
  const ledger = useQuery({
    queryKey: queryKeys.accounts.ledger(accountId, page, size),
    queryFn: ({ signal }) => getLedger(accountId, page, size, signal),
    placeholderData: keepPreviousData,
  });

  const setPage = (next: number, nextSize = size) => {
    const p = new URLSearchParams(params);
    p.set('page', String(next));
    p.set('size', String(nextSize));
    setParams(p, { replace: true });
  };

  const columns: Column<LedgerEntry>[] = [
    { id: 'date', header: 'Posted', cell: (e) => <span className="text-muted-foreground tabular-nums">{formatDateTime(e.createdAt)}</span> },
    { id: 'type', header: 'Journal', cell: (e) => <Badge tone="outline">{humanize(e.journalType)}</Badge>, hideBelow: 'sm' },
    { id: 'description', header: 'Description', cell: (e) => <span className="block max-w-64 truncate">{e.description ?? '—'}</span>, hideBelow: 'md' },
    {
      id: 'payment',
      header: 'Payment',
      cell: (e) =>
        e.paymentId ? (
          <Link
            to={`/analyst/payments/${e.paymentId}`}
            onClick={(event) => event.stopPropagation()}
            className="font-mono text-xs text-primary hover:underline"
          >
            {shortId(e.paymentId)}
          </Link>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
      hideBelow: 'lg',
    },
    {
      id: 'direction',
      header: 'Direction',
      cell: (e) =>
        e.direction === 'CREDIT' ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            <ArrowDownLeft className="size-3.5" aria-hidden="true" /> Credit
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-700 dark:text-rose-400">
            <ArrowUpRight className="size-3.5" aria-hidden="true" /> Debit
          </span>
        ),
    },
    {
      id: 'amount',
      header: 'Amount',
      align: 'right',
      cell: (e) => (
        <MoneyText
          minor={e.amountMinor}
          currency={e.currency}
          direction={e.direction === 'CREDIT' ? 'credit' : 'debit'}
          className={cn('font-semibold', e.direction === 'DEBIT' && 'text-rose-700 dark:text-rose-400')}
        />
      ),
    },
  ];

  return (
    <Card className="gap-0 overflow-hidden">
      <DataTable
        columns={columns}
        rows={ledger.data?.content}
        getRowId={(e) => e.id}
        isLoading={ledger.isLoading}
        error={ledger.error}
        onRetry={() => void ledger.refetch()}
        onRowClick={(e) => (e.paymentId ? navigate(`/analyst/payments/${e.paymentId}`) : undefined)}
        caption="Ledger entries"
        empty={<EmptyState icon={Banknote} title="No ledger entries" compact />}
      />
      {ledger.data && ledger.data.totalElements > 0 ? (
        <Pagination
          page={ledger.data.page}
          size={ledger.data.size}
          totalElements={ledger.data.totalElements}
          totalPages={ledger.data.totalPages}
          isFetching={ledger.isFetching}
          onPageChange={(p) => setPage(p)}
          onSizeChange={(s) => setPage(0, s)}
        />
      ) : null}
    </Card>
  );
}

const HOLD_TONE: Record<string, 'warning' | 'neutral' | 'success'> = { ACTIVE: 'warning', RELEASED: 'neutral', SETTLED: 'success' };

function HoldsTable({ accountId }: { accountId: string }) {
  const navigate = useNavigate();
  const holds = useQuery({
    queryKey: queryKeys.accounts.holds(accountId),
    queryFn: ({ signal }) => getHolds(accountId, signal),
  });
  const columns: Column<Hold>[] = [
    { id: 'created', header: 'Placed', cell: (h) => <span className="text-muted-foreground tabular-nums">{formatDateTime(h.createdAt)}</span> },
    { id: 'payment', header: 'Payment', cell: (h) => <span className="font-mono text-xs">{shortId(h.paymentId)}</span> },
    { id: 'status', header: 'Status', cell: (h) => <Badge tone={HOLD_TONE[h.status] ?? 'neutral'}>{h.status}</Badge> },
    { id: 'updated', header: 'Updated', cell: (h) => <span className="text-muted-foreground">{formatDateTime(h.updatedAt)}</span>, hideBelow: 'md' },
    { id: 'amount', header: 'Amount', align: 'right', cell: (h) => <MoneyText minor={h.amountMinor} currency={h.currency} className="font-semibold" /> },
  ];
  return (
    <Card className="gap-0 overflow-hidden">
      <DataTable
        columns={columns}
        rows={holds.data}
        getRowId={(h) => h.id}
        isLoading={holds.isLoading}
        error={holds.error}
        onRetry={() => void holds.refetch()}
        onRowClick={(h) => navigate(`/analyst/payments/${h.paymentId}`)}
        caption="Funds holds"
        empty={<EmptyState icon={Lock} title="No holds" description="Holds appear while payments are in flight." compact />}
      />
    </Card>
  );
}

function AccountPayments({ accountId }: { accountId: string }) {
  const navigate = useNavigate();
  const [page, setPage] = useState(0);
  const params = { accountId, page, size: 10 };
  const payments = useQuery({
    queryKey: queryKeys.payments.list(params),
    queryFn: ({ signal }) => listPayments(params, signal),
    placeholderData: keepPreviousData,
  });
  const columns: Column<PaymentResponse>[] = [
    { id: 'date', header: 'Created', cell: (p) => <span className="text-muted-foreground tabular-nums">{formatDateTime(p.createdAt)}</span> },
    { id: 'customer', header: 'Customer', cell: (p) => `@${p.customerId}`, hideBelow: 'sm' },
    { id: 'category', header: 'Category', cell: (p) => mccLabel(p.merchantCategory), hideBelow: 'md' },
    { id: 'risk', header: 'Risk', cell: (p) => <RiskBadge score={p.riskScore} compact /> },
    { id: 'status', header: 'Status', cell: (p) => <StatusBadge status={p.status} /> },
    { id: 'amount', header: 'Amount', align: 'right', cell: (p) => <MoneyText minor={p.amountMinor} currency={p.currency} className="font-semibold" /> },
  ];
  return (
    <Card className="gap-0 overflow-hidden">
      <DataTable
        columns={columns}
        rows={payments.data?.content}
        getRowId={(p) => p.id}
        isLoading={payments.isLoading}
        error={payments.error}
        onRetry={() => void payments.refetch()}
        onRowClick={(p) => navigate(`/analyst/payments/${p.id}`)}
        caption="Payments from this account"
        empty={<EmptyState title="No payments from this account" compact />}
      />
      {payments.data && payments.data.totalElements > 0 ? (
        <Pagination
          page={payments.data.page}
          size={payments.data.size}
          totalElements={payments.data.totalElements}
          totalPages={payments.data.totalPages}
          isFetching={payments.isFetching}
          onPageChange={setPage}
        />
      ) : null}
    </Card>
  );
}

function DepositDialog({ account, open, onOpenChange }: { account: AccountResponse; open: boolean; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  const schema = z.object({
    amount: z
      .string()
      .trim()
      .min(1, 'Enter an amount')
      .refine((v) => amountPattern(account.currency).test(normalizeAmountInput(v)), 'Use digits with up to 2 decimal places')
      .refine((v) => (canonicalAmount(v, account.currency) ?? '0') !== '0.00', 'The amount must be greater than zero'),
    reference: z.string().trim().min(3, 'Add a reference (at least 3 characters)').max(80, 'Keep it under 80 characters'),
  });
  type DepositValues = z.infer<typeof schema>;
  const form = useForm<DepositValues>({ resolver: zodResolver(schema), defaultValues: { amount: '', reference: 'Top-up' } });

  useEffect(() => {
    if (open) form.reset({ amount: '', reference: 'Top-up' });
  }, [open, form]);

  const deposit = useMutation({
    mutationFn: (values: DepositValues) =>
      depositToAccount(account.id, { amount: canonicalAmount(values.amount, account.currency) ?? values.amount, reference: values.reference }),
    onSuccess: (_data, values) => {
      toast.success('Deposit posted', {
        description: `${formatMoney(parseAmountToMinor(values.amount, account.currency), account.currency)} credited via a balanced DEPOSIT journal.`,
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.accounts.all });
      onOpenChange(false);
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Deposit funds</DialogTitle>
          <DialogDescription>
            Posts a balanced DEPOSIT journal from the {account.currency} system account to {account.ownerName ?? account.ownerId}.
          </DialogDescription>
        </DialogHeader>
        <form id="deposit-form" onSubmit={form.handleSubmit((v) => deposit.mutate(v))} className="space-y-4" noValidate>
          <div className="space-y-2">
            <Label htmlFor="deposit-amount">Amount ({account.currency})</Label>
            <Input id="deposit-amount" inputMode="decimal" placeholder="1000.00" aria-invalid={!!form.formState.errors.amount} {...form.register('amount')} />
            {form.formState.errors.amount ? (
              <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {form.formState.errors.amount.message}
              </p>
            ) : null}
          </div>
          <div className="space-y-2">
            <Label htmlFor="deposit-reference">Reference</Label>
            <Input id="deposit-reference" aria-invalid={!!form.formState.errors.reference} {...form.register('reference')} />
            {form.formState.errors.reference ? (
              <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {form.formState.errors.reference.message}
              </p>
            ) : null}
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="deposit-form" loading={deposit.isPending}>
            Post deposit
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
