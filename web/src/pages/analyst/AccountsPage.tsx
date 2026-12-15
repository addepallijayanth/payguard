import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Landmark, Search, X } from 'lucide-react';
import { listAccounts } from '@/api/accounts';
import { queryKeys } from '@/api/queryKeys';
import type { AccountListParams, AccountResponse } from '@/api/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CopyButton } from '@/components/shared/CopyButton';
import { DataTable, Pagination, type Column } from '@/components/shared/DataTable';
import { MoneyText } from '@/components/shared/MoneyText';
import { PageHeader } from '@/components/shared/PageHeader';
import { EmptyState } from '@/components/shared/states';
import { useDebouncedValue } from '@/hooks/useDocumentTitle';
import { mccLabel } from '@/lib/labels';
import { accountPath, isAccountNumber, isUuid, normalizeAccountNumber, type AccountLinkState } from '@/lib/utils';

const ALL = 'ALL';
const TYPES = ['CUSTOMER', 'MERCHANT', 'SYSTEM'];

function accountTypeTone(type: string): 'primary' | 'neutral' | 'info' {
  return type === 'MERCHANT' ? 'primary' : type === 'SYSTEM' ? 'neutral' : 'info';
}

export default function AccountsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [draft, setDraft] = useState(params.get('owner') ?? params.get('number') ?? '');
  const debounced = useDebouncedValue(draft.trim(), 350);

  const owner = params.get('owner') ?? '';
  const number = params.get('number') ?? '';
  const type = params.get('type') ?? ALL;
  const page = Math.max(0, Number(params.get('page') ?? 0) || 0);
  const size = Number(params.get('size') ?? 20) || 20;

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === '' || value === ALL) next.delete(key);
      else next.set(key, value);
    }
    if (!('page' in changes)) next.delete('page');
    setParams(next, { replace: true });
  };

  // Debounced search: an account number (PG-000-01-IN) filters by number, anything else by owner id.
  // UUIDs are handled as "jump to account" on submit instead.
  useEffect(() => {
    if (isUuid(debounced)) return;
    const byNumber = isAccountNumber(debounced);
    const nextOwner = byNumber ? '' : debounced;
    const nextNumber = byNumber ? normalizeAccountNumber(debounced) : '';
    if (nextOwner === owner && nextNumber === number) return;
    const next = new URLSearchParams(params);
    if (nextOwner) next.set('owner', nextOwner);
    else next.delete('owner');
    if (nextNumber) next.set('number', nextNumber);
    else next.delete('number');
    next.delete('page');
    setParams(next, { replace: true });
  }, [debounced, owner, number, params, setParams]);

  const query: AccountListParams = {
    ownerId: owner || undefined,
    accountNumber: number || undefined,
    type: type === ALL ? undefined : type,
    page,
    size,
  };
  const accounts = useQuery({
    queryKey: queryKeys.accounts.list(query),
    queryFn: ({ signal }) => listAccounts(query, signal),
    placeholderData: keepPreviousData,
  });

  // Enter on an exact account number (or an internal id) opens that account directly.
  const target = draft.trim();
  const canOpen = isAccountNumber(target) || isUuid(target);
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (canOpen) navigate(`/analyst/accounts/${isUuid(target) ? target : normalizeAccountNumber(target)}`);
  };

  const openAccount = (a: AccountResponse) => {
    const state: AccountLinkState = { accountId: a.id };
    navigate(accountPath(a), { state });
  };

  const columns: Column<AccountResponse>[] = [
    {
      id: 'id',
      header: 'Account',
      cell: (a) => (
        <span className="inline-flex items-center gap-0.5 font-mono text-xs font-medium whitespace-nowrap">
          {a.accountNumber}
          {a.accountNumber ? <CopyButton value={a.accountNumber} label="Copy account number" /> : null}
        </span>
      ),
    },
    {
      id: 'owner',
      header: 'Owner',
      cell: (a) => (
        <div className="min-w-0">
          <span className="block truncate font-medium">{a.ownerName ?? a.ownerId}</span>
          <span className="block truncate text-xs text-muted-foreground">
            @{a.ownerId}
            {a.email ? ` · ${a.email}` : ''}
          </span>
        </div>
      ),
    },
    {
      id: 'type',
      header: 'Type',
      cell: (a) => (
        <div>
          <Badge tone={accountTypeTone(a.type)}>{a.type}</Badge>
          {a.merchantCategory ? <span className="mt-0.5 block text-xs text-muted-foreground">{mccLabel(a.merchantCategory)}</span> : null}
        </div>
      ),
      hideBelow: 'sm',
    },
    { id: 'currency', header: 'Ccy', cell: (a) => <span className="font-mono text-xs">{a.currency}</span>, hideBelow: 'md' },
    {
      id: 'available',
      header: 'Available',
      align: 'right',
      cell: (a) => <MoneyText minor={a.availableMinor} currency={a.currency} className="font-medium" />,
    },
    {
      id: 'held',
      header: 'Held',
      align: 'right',
      cell: (a) => <MoneyText minor={a.heldMinor} currency={a.currency} className="text-muted-foreground" />,
      hideBelow: 'lg',
    },
    {
      id: 'ledger',
      header: 'Ledger',
      align: 'right',
      cell: (a) => <MoneyText minor={a.ledgerBalanceMinor} currency={a.currency} />,
      hideBelow: 'md',
    },
    {
      id: 'status',
      header: 'Status',
      cell: (a) => <Badge tone={a.status === 'ACTIVE' ? 'success' : 'danger'}>{a.status}</Badge>,
    },
  ];

  return (
    <>
      <PageHeader title="Accounts" description="Search customer, merchant and system accounts; open one to see balances, holds and its ledger." />
      <Card className="gap-0 overflow-hidden">
        <form onSubmit={onSubmit} className="flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center">
          <div className="relative flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Owner id (sanidhya-s) or account number (PG-000-01-IN)"
              className="pl-9"
              aria-label="Search by owner id or account number"
            />
          </div>
          <Select value={type} onValueChange={(v) => update({ type: v })}>
            <SelectTrigger className="sm:w-44" aria-label="Filter by account type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All types</SelectItem>
              {TYPES.map((t) => (
                <SelectItem key={t} value={t}>
                  {t.charAt(0) + t.slice(1).toLowerCase()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {canOpen ? (
            <Button type="submit" size="sm">
              Open account
            </Button>
          ) : null}
          {owner || number || type !== ALL ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setDraft('');
                update({ owner: null, number: null, type: null });
              }}
            >
              <X aria-hidden="true" /> Clear
            </Button>
          ) : null}
        </form>
        <DataTable
          columns={columns}
          rows={accounts.data?.content}
          getRowId={(a) => a.id}
          isLoading={accounts.isLoading}
          error={accounts.error}
          onRetry={() => void accounts.refetch()}
          onRowClick={openAccount}
          rowLabel={(a) => `Account of ${a.ownerName ?? a.ownerId}`}
          caption="Accounts"
          empty={<EmptyState icon={Landmark} title="No accounts found" description="Try another owner id, account number or type." compact />}
        />
        {accounts.data && accounts.data.totalElements > 0 ? (
          <Pagination
            page={accounts.data.page}
            size={accounts.data.size}
            totalElements={accounts.data.totalElements}
            totalPages={accounts.data.totalPages}
            isFetching={accounts.isFetching}
            onPageChange={(p) => update({ page: String(p) })}
            onSizeChange={(s) => update({ size: String(s), page: null })}
          />
        ) : null}
      </Card>
    </>
  );
}
