import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { CircleAlert, CircleCheck, Hash, LoaderCircle, Search, Store, User } from 'lucide-react';
import { isApiError } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import type { PublicAccount } from '@/api/types';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/misc';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ErrorState } from '@/components/shared/states';
import { useAccountByNumber, useMerchants, usePublicAccount } from '@/hooks/queries';
import { mccLabel, mccRisk } from '@/lib/labels';
import { cn, isAccountNumber, isUuid, normalizeAccountNumber } from '@/lib/utils';

interface PayeePickerProps {
  mode: 'merchant' | 'account';
  onModeChange: (mode: 'merchant' | 'account') => void;
  value: string;
  onChange: (accountId: string, payee: PublicAccount | null) => void;
  /** Currency of the selected source account; merchants in other currencies are disabled. */
  currency: string | undefined;
  invalid?: boolean;
  describedBy?: string;
}

export function PayeePicker({ mode, onModeChange, value, onChange, currency, invalid, describedBy }: PayeePickerProps) {
  return (
    <Tabs value={mode} onValueChange={(v) => onModeChange(v as 'merchant' | 'account')}>
      <TabsList className="w-full sm:w-auto">
        <TabsTrigger value="merchant">
          <Store aria-hidden="true" />
          Merchant directory
        </TabsTrigger>
        <TabsTrigger value="account">
          <Hash aria-hidden="true" />
          Account number
        </TabsTrigger>
      </TabsList>
      <TabsContent value="merchant">
        <MerchantList value={value} onChange={onChange} currency={currency} invalid={invalid} describedBy={describedBy} />
      </TabsContent>
      <TabsContent value="account">
        <AccountLookup value={value} onChange={onChange} currency={currency} invalid={invalid} describedBy={describedBy} />
      </TabsContent>
    </Tabs>
  );
}

function RiskDots({ risk }: { risk: number }) {
  const level = risk >= 0.6 ? 3 : risk >= 0.25 ? 2 : 1;
  const color = level === 3 ? 'bg-rose-500' : level === 2 ? 'bg-amber-500' : 'bg-emerald-500';
  return (
    <span className="inline-flex items-center gap-0.5" title={`Category risk weight ${risk.toFixed(2)}`} aria-hidden="true">
      {[1, 2, 3].map((i) => (
        <span key={i} className={cn('size-1.5 rounded-full', i <= level ? color : 'bg-muted-foreground/20')} />
      ))}
    </span>
  );
}

function MerchantList({
  value,
  onChange,
  currency,
  invalid,
  describedBy,
}: Omit<PayeePickerProps, 'mode' | 'onModeChange'>) {
  const merchants = useMerchants();
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = [...(merchants.data ?? [])].sort((a, b) => a.displayName.localeCompare(b.displayName));
    if (!q) return list;
    return list.filter(
      (m) =>
        m.displayName.toLowerCase().includes(q) ||
        m.accountNumber.toLowerCase().includes(q) ||
        mccLabel(m.merchantCategory).toLowerCase().includes(q) ||
        (m.merchantCategory ?? '').includes(q),
    );
  }, [merchants.data, query]);

  if (merchants.isLoading) {
    return (
      <div className="grid gap-2 sm:grid-cols-2">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-16 rounded-lg" />
        ))}
      </div>
    );
  }
  if (merchants.error) {
    return <ErrorState error={merchants.error} onRetry={() => void merchants.refetch()} compact />;
  }

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search merchants, categories or account numbers"
          className="pl-9"
          aria-label="Search merchants"
        />
      </div>
      <div
        role="radiogroup"
        aria-label="Merchants"
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className={cn(
          'grid max-h-80 gap-2 overflow-y-auto rounded-lg p-0.5 sm:grid-cols-2',
          invalid && 'ring-2 ring-destructive/30',
        )}
      >
        {filtered.length === 0 ? (
          <p className="col-span-full py-6 text-center text-sm text-muted-foreground">No merchants match “{query}”.</p>
        ) : (
          filtered.map((merchant) => {
            const selected = merchant.id === value;
            const wrongCurrency = !!currency && merchant.currency !== currency;
            const inactive = merchant.status !== 'ACTIVE';
            const disabled = wrongCurrency || inactive;
            return (
              <button
                key={merchant.id}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={disabled}
                onClick={() => onChange(merchant.id, merchant)}
                className={cn(
                  'flex items-center gap-3 rounded-lg border bg-card p-3 text-left transition-all',
                  'hover:border-primary/40 hover:bg-accent/40 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
                  'disabled:cursor-not-allowed disabled:opacity-50',
                  selected && 'border-primary bg-accent/60 ring-1 ring-primary',
                )}
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-400/10 dark:text-indigo-300">
                  <Store className="size-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{merchant.displayName}</span>
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="truncate">{mccLabel(merchant.merchantCategory)}</span>
                    <RiskDots risk={mccRisk(merchant.merchantCategory)} />
                  </span>
                  {merchant.accountNumber ? (
                    <span className="block font-mono text-[11px] text-muted-foreground/80">{merchant.accountNumber}</span>
                  ) : null}
                </span>
                <span className="flex flex-col items-end gap-1">
                  <Badge tone={wrongCurrency ? 'neutral' : 'outline'} className="font-mono text-[10px]">
                    {merchant.currency}
                  </Badge>
                  {selected ? <CircleCheck className="size-4 text-primary" aria-hidden="true" /> : null}
                </span>
              </button>
            );
          })
        )}
      </div>
      {currency ? (
        <p className="text-xs text-muted-foreground">Merchants that do not accept {currency} are disabled. PayGuard does not convert currencies.</p>
      ) : null}
    </div>
  );
}

/** Account number for an internal id the app has already seen (merchant directory or an earlier lookup). */
function cachedAccountNumber(queryClient: QueryClient, id: string): string | null {
  const known: (PublicAccount | undefined)[] = [
    ...(queryClient.getQueryData<PublicAccount[]>(queryKeys.accounts.merchants()) ?? []),
    queryClient.getQueryData<PublicAccount>(queryKeys.accounts.public(id)),
    ...queryClient.getQueriesData<PublicAccount>({ queryKey: ['accounts', 'by-number'] }).map(([, data]) => data),
  ];
  return known.find((account) => account?.id === id)?.accountNumber || null;
}

function AccountLookup({
  value,
  onChange,
  currency,
  invalid,
  describedBy,
}: Omit<PayeePickerProps, 'mode' | 'onModeChange'>) {
  const queryClient = useQueryClient();
  // The form keeps the payee's internal id; show the account number instead when it is already known.
  const [draft, setDraft] = useState(() => (isUuid(value) ? (cachedAccountNumber(queryClient, value) ?? value) : value));
  const trimmed = draft.trim();
  // Payers normally type the account number (PG-000-02-IN); a full account ID (UUID) still works.
  const byId = isUuid(trimmed);
  const byNumber = !byId && isAccountNumber(trimmed);
  const number = byNumber ? normalizeAccountNumber(trimmed) : '';
  const valid = byId || byNumber;
  const idLookup = usePublicAccount(trimmed, byId);
  const numberLookup = useAccountByNumber(number, byNumber);
  const lookup = byNumber ? numberLookup : idLookup;
  const payee = byNumber
    ? numberLookup.data && numberLookup.data.accountNumber === number
      ? numberLookup.data
      : null
    : idLookup.data && idLookup.data.id === trimmed
      ? idLookup.data
      : null;
  const notFound = isApiError(lookup.error) && (lookup.error.status === 404 || lookup.error.status === 400);

  const handleChange = (next: string) => {
    setDraft(next);
    // Push the input up immediately (an account ID is usable as is); the resolved account ID and the
    // payee details follow once the lookup resolves.
    onChange(next.trim(), null);
  };

  // Report the resolved payee to the form when the lookup result arrives for the current id.
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    if (payee) onChangeRef.current(payee.id, payee);
  }, [payee]);

  // An id that was not cached resolves here: swap it for the account number in the input.
  useEffect(() => {
    if (!byId || !payee?.accountNumber) return;
    queryClient.setQueryData(queryKeys.accounts.byNumber(payee.accountNumber), payee);
    setDraft(payee.accountNumber);
  }, [byId, payee, queryClient]);

  return (
    <div className="space-y-3">
      <Input
        value={draft}
        onChange={(e) => handleChange(e.target.value)}
        placeholder="e.g. PG-000-02-IN"
        className="font-mono text-[13px]"
        aria-label="Payee account number"
        aria-invalid={invalid || (trimmed !== '' && !valid) || undefined}
        aria-describedby={describedBy}
        autoComplete="off"
        spellCheck={false}
      />
      {trimmed === '' ? (
        <p className="text-xs text-muted-foreground">
          Enter the account number the payee shared with you. We show a masked name so you can confirm it.
        </p>
      ) : !valid ? (
        <p className="text-xs text-muted-foreground">
          An account number looks like <span className="font-mono">PG-000-02-IN</span> (merchants{' '}
          <span className="font-mono">PGM-000-01-IN</span>).
        </p>
      ) : lookup.isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> Looking up the account…
        </p>
      ) : notFound ? (
        <p className="flex items-center gap-2 text-sm text-rose-600 dark:text-rose-400">
          <CircleAlert className="size-4" aria-hidden="true" /> No PayGuard account was found with this{' '}
          {byNumber ? 'number' : 'ID'}.
        </p>
      ) : lookup.error ? (
        <ErrorState error={lookup.error} onRetry={() => void lookup.refetch()} compact />
      ) : payee ? (
        <div className="flex items-center gap-3 rounded-lg border bg-card p-3" aria-live="polite">
          <span className="flex size-9 items-center justify-center rounded-lg bg-slate-100 text-slate-600 dark:bg-slate-400/10 dark:text-slate-300">
            {payee.type === 'MERCHANT' ? <Store className="size-4" aria-hidden="true" /> : <User className="size-4" aria-hidden="true" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{payee.displayName}</p>
            <p className="text-xs text-muted-foreground">
              {payee.accountNumber ? <span className="font-mono">{payee.accountNumber} · </span> : null}
              {payee.type === 'MERCHANT' ? mccLabel(payee.merchantCategory) : 'Personal account'} · {payee.currency}
            </p>
          </div>
          {payee.status !== 'ACTIVE' ? (
            <Badge tone="danger">{payee.status}</Badge>
          ) : currency && payee.currency !== currency ? (
            <Badge tone="warning">{payee.currency} only</Badge>
          ) : (
            <Badge tone="success">
              <CircleCheck aria-hidden="true" /> Verified
            </Badge>
          )}
        </div>
      ) : null}
    </div>
  );
}
