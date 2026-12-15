import { Link, useNavigate, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ReceiptText, Send, X } from 'lucide-react';
import { listPayments } from '@/api/payments';
import { queryKeys } from '@/api/queryKeys';
import type { PaymentListParams, PaymentResponse, PaymentStatus } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { RiskBadge, StatusBadge } from '@/components/shared/badges';
import { DataTable, Pagination, type Column } from '@/components/shared/DataTable';
import { MoneyText } from '@/components/shared/MoneyText';
import { PageHeader } from '@/components/shared/PageHeader';
import { PayeeName } from '@/components/shared/PayeeName';
import { EmptyState } from '@/components/shared/states';
import { useMyAccounts } from '@/hooks/queries';
import { accountRef, formatDateTime } from '@/lib/format';
import { PAYMENT_STATUSES, paymentStatusMeta } from '@/lib/labels';

const ALL = 'ALL';

export default function PaymentsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const accounts = useMyAccounts();

  const page = Math.max(0, Number(params.get('page') ?? 0) || 0);
  const size = Number(params.get('size') ?? 20) || 20;
  const status = (params.get('status') ?? ALL) as PaymentStatus | typeof ALL;
  // The address carries the account number (?account=PG-000-01-IN); the payments API filters by the internal id.
  const accountParam = params.get('account')?.trim() ?? '';
  const selectedAccount = accountParam
    ? accounts.data?.find((a) => a.accountNumber === accountParam.toUpperCase() || a.id === accountParam)
    : undefined;
  const accountFilter = selectedAccount ? selectedAccount.accountNumber || selectedAccount.id : ALL;
  const waitingForAccounts = accountParam !== '' && accounts.isLoading;

  const query: PaymentListParams = {
    page,
    size,
    status: status === ALL ? undefined : status,
    accountId: selectedAccount?.id,
  };

  const payments = useQuery({
    queryKey: queryKeys.payments.list(query),
    queryFn: ({ signal }) => listPayments(query, signal),
    placeholderData: keepPreviousData,
    enabled: !waitingForAccounts,
  });

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === ALL || value === '') next.delete(key);
      else next.set(key, value);
    }
    if (!('page' in changes)) next.delete('page');
    setParams(next, { replace: true });
  };

  const filtered = status !== ALL || accountFilter !== ALL;

  const columns: Column<PaymentResponse>[] = [
    {
      id: 'date',
      header: 'Date',
      cell: (p) => <span className="text-muted-foreground tabular-nums">{formatDateTime(p.createdAt)}</span>,
      hideBelow: 'md',
    },
    {
      id: 'payee',
      header: 'Payee',
      cell: (p) => (
        <Link to={`/app/payments/${p.id}`} className="block focus-visible:outline-none" onClick={(e) => e.stopPropagation()}>
          <PayeeName accountId={p.toAccountId} merchantCategory={p.merchantCategory} />
        </Link>
      ),
    },
    {
      id: 'description',
      header: 'Description',
      cell: (p) => <span className="block max-w-56 truncate text-muted-foreground">{p.description || '—'}</span>,
      hideBelow: 'lg',
    },
    {
      id: 'account',
      header: 'From',
      cell: (p) => (
        <span className="font-mono text-xs text-muted-foreground">
          {accountRef(accounts.data?.find((a) => a.id === p.fromAccountId) ?? { id: p.fromAccountId })}
        </span>
      ),
      hideBelow: 'lg',
    },
    {
      id: 'risk',
      header: 'Risk',
      cell: (p) => <RiskBadge score={p.riskScore} compact />,
      hideBelow: 'sm',
    },
    { id: 'status', header: 'Status', cell: (p) => <StatusBadge status={p.status} /> },
    {
      id: 'amount',
      header: 'Amount',
      align: 'right',
      cell: (p) => <MoneyText minor={p.amountMinor} currency={p.currency} direction="debit" className="font-semibold" />,
    },
  ];

  return (
    <>
      <PageHeader
        title="Payments"
        description="Every payment you have sent, newest first, with its live saga status."
        actions={
          <Button asChild>
            <Link to="/app/send">
              <Send aria-hidden="true" /> Send money
            </Link>
          </Button>
        }
      />

      <Card className="gap-0 overflow-hidden">
        <div className="flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center">
          <Select value={accountFilter} onValueChange={(v) => update({ account: v })}>
            <SelectTrigger className="sm:w-64" aria-label="Filter by account">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All accounts</SelectItem>
              {(accounts.data ?? []).map((a) => (
                <SelectItem key={a.id} value={a.accountNumber || a.id}>
                  {a.currency} {accountRef(a)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={status} onValueChange={(v) => update({ status: v })}>
            <SelectTrigger className="sm:w-48" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {PAYMENT_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {paymentStatusMeta(s).label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {filtered ? (
            <Button variant="ghost" size="sm" onClick={() => update({ status: null, account: null })}>
              <X aria-hidden="true" /> Clear filters
            </Button>
          ) : null}
        </div>

        <DataTable
          columns={columns}
          rows={payments.data?.content}
          getRowId={(p) => p.id}
          isLoading={payments.isLoading || waitingForAccounts}
          error={payments.error}
          onRetry={() => void payments.refetch()}
          onRowClick={(p) => navigate(`/app/payments/${p.id}`)}
          rowLabel={(p) => `Payment ${p.id}`}
          caption="Your payments"
          empty={
            <EmptyState
              icon={ReceiptText}
              title={filtered ? 'No payments match these filters' : 'No payments yet'}
              description={filtered ? 'Try another status or account.' : 'Payments you send will appear here.'}
              compact
            />
          }
        />
        {payments.data && payments.data.totalElements > 0 ? (
          <Pagination
            page={payments.data.page}
            size={payments.data.size}
            totalElements={payments.data.totalElements}
            totalPages={payments.data.totalPages}
            isFetching={payments.isFetching}
            onPageChange={(p) => update({ page: String(p) })}
            onSizeChange={(s) => update({ size: String(s), page: null })}
          />
        ) : null}
      </Card>
    </>
  );
}
