import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ChevronDown,
  CircleAlert,
  KeyRound,
  Lock,
  RefreshCw,
  Send,
  ShieldCheck,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Zap,
} from 'lucide-react';
import { ApiError, isApiError } from '@/api/client';
import { createPayment, type CreatePaymentResult } from '@/api/payments';
import { queryKeys } from '@/api/queryKeys';
import type { CreatePaymentRequest, PublicAccount } from '@/api/types';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/misc';
import { PageHeader } from '@/components/shared/PageHeader';
import { EmptyState, ErrorState } from '@/components/shared/states';
import {
  createSendMoneySchema,
  EMPTY_SEND_MONEY,
  toCreatePaymentRequest,
  type SendMoneyContext,
  type SendMoneyFormValues,
} from '@/features/payments/sendMoneySchema';
import { PayeePicker } from '@/features/payments/PayeePicker';
import { useMerchants, useMyAccounts } from '@/hooks/queries';
import { accountRef, maskAccountId } from '@/lib/format';
import { CHANNEL_LABELS, CHANNELS, countryName, DEFAULT_BLOCKED_COUNTRIES, mccLabel } from '@/lib/labels';
import { currencySymbol, formatMoney, parseAmountToMinor } from '@/lib/money';
import { cn, isUuid } from '@/lib/utils';
import { randomDeviceId, uuid } from '@/lib/uuid';

interface Attempt {
  key: string;
  fingerprint: string;
}

interface SubmitVariables {
  request: CreatePaymentRequest;
  idempotencyKey: string;
}

/** Transient failures where re-sending the same Idempotency-Key is safe and useful. */
function isRetryableSubmit(error: unknown): boolean {
  if (!isApiError(error)) return false;
  // 409 = the same key is still being processed: retrying replays the stored response.
  return error.status === 0 || error.status === 409 || error.status === 502 || error.status === 503 || error.status === 504;
}

interface Scenario {
  id: string;
  label: string;
  hint: string;
  merchantId: string;
  amount: string;
  description: string;
  channel: SendMoneyFormValues['channel'];
  country?: string;
  newDevice?: boolean;
}

/** Demo presets that exercise the fraud rules from contracts section 9 (merchants from the seed data). */
const SCENARIOS: Scenario[] = [
  {
    id: 'everyday',
    label: 'Everyday purchase',
    hint: 'Low-risk grocery order at Swiggy Instamart: approves and settles instantly',
    merchantId: 'b1000000-0000-4000-8000-000000000001', // Swiggy Instamart, PGM-000-01-IN
    amount: '850.00',
    description: 'Weekly groceries',
    channel: 'WEB',
    country: 'IN',
  },
  {
    id: 'crypto',
    label: 'High-risk merchant',
    hint: 'CoinDCX crypto exchange, new device, API channel: likely review',
    merchantId: 'b1000000-0000-4000-8000-000000000010', // CoinDCX, PGM-000-10-IN
    amount: '45000.00',
    description: 'Crypto top-up',
    channel: 'API',
    country: 'IN',
    newDevice: true,
  },
  {
    id: 'giftcards',
    label: 'Gift-card structuring',
    hint: 'Round amount of Google Play gift cards from a new device',
    merchantId: 'b1000000-0000-4000-8000-000000000008', // Google Play, PGM-000-08-IN
    amount: '10000.00',
    description: 'Google Play gift cards',
    channel: 'MOBILE',
    country: 'IN',
    newDevice: true,
  },
  {
    id: 'blocked',
    label: 'Blocked country',
    hint: 'Country KP triggers the BLOCKED_COUNTRY rule: declined',
    merchantId: 'b1000000-0000-4000-8000-000000000002', // Zomato, PGM-000-02-IN
    amount: '250.00',
    description: 'Food order',
    channel: 'WEB',
    country: 'KP',
  },
  {
    id: 'travel',
    label: 'Impossible travel',
    hint: 'Country US right after an IN payment: IMPOSSIBLE_TRAVEL',
    merchantId: 'b1000000-0000-4000-8000-000000000004', // JioHotstar, PGM-000-04-IN
    amount: '499.00',
    description: 'JioHotstar subscription',
    channel: 'WEB',
    country: 'US',
  },
];

export default function SendMoneyPage() {
  const accounts = useMyAccounts();
  const merchants = useMerchants();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const [payee, setPayee] = useState<PublicAccount | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const attemptRef = useRef<Attempt | null>(null);

  const ownAccounts = useMemo(() => accounts.data ?? [], [accounts.data]);

  // Cross-field validation reads the latest accounts and payee through a ref, so the
  // resolver (and therefore the form) never has to be recreated.
  const contextRef = useRef<SendMoneyContext>({ accountCurrency: () => undefined, payee: null });
  useLayoutEffect(() => {
    contextRef.current = {
      accountCurrency: (id) => ownAccounts.find((a) => a.id === id)?.currency,
      payee: payee ? { id: payee.id, currency: payee.currency, status: payee.status } : null,
    };
  });
  const schema = useMemo(() => createSendMoneySchema(() => contextRef.current), []);

  const form = useForm<SendMoneyFormValues>({
    resolver: zodResolver(schema),
    defaultValues: EMPTY_SEND_MONEY,
    mode: 'onTouched',
  });
  const { control, register, handleSubmit, setValue, getValues, setError, formState } = form;
  const values = useWatch({ control });

  const fromAccount = ownAccounts.find((a) => a.id === values.fromAccountId);
  const currency = fromAccount?.currency;

  // Pick the source account once accounts load: ?from=<account number> (an internal id also works),
  // else the first active INR account.
  useEffect(() => {
    if (ownAccounts.length === 0 || getValues('fromAccountId')) return;
    const requested = searchParams.get('from')?.trim() ?? '';
    const active = ownAccounts.filter((a) => a.status === 'ACTIVE');
    const initial =
      (requested ? ownAccounts.find((a) => a.accountNumber === requested.toUpperCase() || a.id === requested) : undefined) ??
      active.find((a) => a.currency === 'INR') ??
      active[0] ??
      ownAccounts[0];
    if (initial) setValue('fromAccountId', initial.id);
  }, [ownAccounts, searchParams, getValues, setValue]);

  const mutation = useMutation<CreatePaymentResult, Error, SubmitVariables>({
    mutationFn: ({ request, idempotencyKey }) => createPayment(request, idempotencyKey),
    retry: (failureCount, error) => failureCount < 3 && isRetryableSubmit(error),
    retryDelay: (attempt) => Math.min(800 * 2 ** attempt, 4_000),
    meta: { silent: true },
    onSuccess: (result, variables) => {
      attemptRef.current = null;
      void queryClient.invalidateQueries({ queryKey: queryKeys.accounts.mine() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.payments.lists() });
      if (result.replayed) {
        toast.info('Replayed: this payment was already submitted', {
          description: 'The server returned the original result for this Idempotency-Key, so nothing was charged twice.',
        });
      } else {
        toast.success('Payment submitted', { description: 'Tracking it live through fraud screening…' });
      }
      if (!result.id) {
        navigate('/app/payments');
        return;
      }
      navigate(`/app/payments/${result.id}`, {
        state: { replayed: result.replayed, idempotencyKey: variables.idempotencyKey },
      });
    },
    onError: (error) => {
      if (!isApiError(error)) return;
      if (error.status === 422 || error.status === 400) {
        // The request itself is wrong: the next submission must use a fresh key.
        attemptRef.current = null;
        setActiveKey(null);
      }
      for (const fieldError of error.fieldErrors) {
        const field = fieldError.field as keyof SendMoneyFormValues;
        if (field in EMPTY_SEND_MONEY) setError(field, { type: 'server', message: fieldError.message });
      }
    },
  });

  const onSubmit = (formValues: SendMoneyFormValues) => {
    if (!currency) return;
    const request = toCreatePaymentRequest(formValues, currency);
    const fingerprint = JSON.stringify(request);
    // One key per logical submission: reused for automatic and manual retries of the same body,
    // regenerated as soon as the user changes anything.
    if (!attemptRef.current || attemptRef.current.fingerprint !== fingerprint) {
      attemptRef.current = { key: uuid(), fingerprint };
    }
    setActiveKey(attemptRef.current.key);
    mutation.mutate({ request, idempotencyKey: attemptRef.current.key });
  };

  const retrySameSubmission = () => {
    if (mutation.variables) mutation.mutate(mutation.variables);
  };

  const applyScenario = (scenario: Scenario) => {
    const inr = ownAccounts.find((a) => a.currency === 'INR' && a.status === 'ACTIVE');
    if (inr) setValue('fromAccountId', inr.id, { shouldValidate: false });
    const merchant = merchants.data?.find((m) => m.id === scenario.merchantId) ?? null;
    setValue('payeeMode', 'merchant');
    setPayee(merchant);
    setValue('toAccountId', scenario.merchantId, { shouldValidate: true });
    setValue('amount', scenario.amount, { shouldValidate: true });
    setValue('description', scenario.description);
    setValue('channel', scenario.channel);
    setValue('country', scenario.country ?? '');
    setValue('deviceId', scenario.newDevice ? randomDeviceId() : '');
    setValue('ipAddress', '');
    setAdvancedOpen(true);
    toast.message(`Scenario: ${scenario.label}`, { description: scenario.hint });
  };

  const amountMinor = currency && values.amount ? parseAmountToMinor(values.amount, currency) : null;
  const exceedsBalance = !!fromAccount && amountMinor !== null && amountMinor > fromAccount.availableMinor;
  const submitError: ApiError | null = mutation.error
    ? isApiError(mutation.error)
      ? mutation.error
      : new ApiError({ status: 0, title: 'Payment failed', detail: mutation.error.message })
    : null;

  if (accounts.isLoading) {
    return (
      <>
        <PageHeader title="Send money" />
        <div className="grid gap-6 lg:grid-cols-3">
          <Skeleton className="h-[560px] rounded-xl lg:col-span-2" />
          <Skeleton className="h-72 rounded-xl" />
        </div>
      </>
    );
  }
  if (accounts.error) {
    return (
      <>
        <PageHeader title="Send money" />
        <Card>
          <ErrorState error={accounts.error} onRetry={() => void accounts.refetch()} />
        </Card>
      </>
    );
  }
  if (ownAccounts.length === 0) {
    return (
      <>
        <PageHeader title="Send money" />
        <Card>
          <EmptyState title="No account to pay from" description="You need an active account before you can send money." />
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Send money"
        description="Payments are screened in real time by the PayGuard fraud engine before they settle."
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">
                <Sparkles aria-hidden="true" />
                Demo scenarios
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-80">
              <DropdownMenuLabel>Pre-fill a scenario that exercises the fraud rules</DropdownMenuLabel>
              {SCENARIOS.map((scenario) => (
                <DropdownMenuItem key={scenario.id} onSelect={() => applyScenario(scenario)} className="flex-col items-start gap-0.5">
                  <span className="font-medium">{scenario.label}</span>
                  <span className="text-xs text-muted-foreground">{scenario.hint}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />

      <form onSubmit={handleSubmit(onSubmit)} noValidate className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardContent className="space-y-7 pt-5">
            {/* From account */}
            <div className="space-y-2">
              <Label htmlFor="fromAccountId">From account</Label>
              <Controller
                control={control}
                name="fromAccountId"
                render={({ field, fieldState }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger
                      id="fromAccountId"
                      className="h-11"
                      aria-invalid={!!fieldState.error}
                      aria-describedby={fieldState.error ? 'fromAccountId-error' : undefined}
                    >
                      <SelectValue placeholder="Choose an account" />
                    </SelectTrigger>
                    <SelectContent>
                      {ownAccounts.map((account) => (
                        <SelectItem key={account.id} value={account.id} disabled={account.status !== 'ACTIVE'}>
                          <span className="font-medium">{account.currency}</span>
                          <span className="font-mono text-xs text-muted-foreground">{accountRef(account)}</span>
                          <span className="text-muted-foreground">·</span>
                          <span className="tabular-nums">{formatMoney(account.availableMinor, account.currency)} available</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
              <FieldError id="fromAccountId-error" message={formState.errors.fromAccountId?.message} />
            </div>

            {/* Payee */}
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">Pay to</legend>
              <PayeePicker
                mode={values.payeeMode ?? 'merchant'}
                onModeChange={(mode) => setValue('payeeMode', mode)}
                value={values.toAccountId ?? ''}
                currency={currency}
                invalid={!!formState.errors.toAccountId}
                describedBy={formState.errors.toAccountId ? 'toAccountId-error' : undefined}
                onChange={(id, info) => {
                  setPayee(info);
                  setValue('toAccountId', id, { shouldValidate: formState.isSubmitted || !!info, shouldDirty: true });
                }}
              />
              <FieldError id="toAccountId-error" message={formState.errors.toAccountId?.message} />
            </fieldset>

            {/* Amount + description */}
            <div className="grid gap-5 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="amount">Amount</Label>
                <div className="relative">
                  <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm font-medium text-muted-foreground">
                    {currency ? currencySymbol(currency) : ''}
                  </span>
                  <Input
                    id="amount"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0.00"
                    className="h-11 pl-8 text-lg font-semibold tabular-nums"
                    aria-invalid={!!formState.errors.amount}
                    aria-describedby="amount-help amount-error"
                    {...register('amount')}
                  />
                </div>
                <p id="amount-help" className="text-xs text-muted-foreground" aria-live="polite">
                  {amountMinor !== null && currency ? (
                    <>
                      You send <span className="font-medium text-foreground tabular-nums">{formatMoney(amountMinor, currency)}</span>
                      {fromAccount ? (
                        <>
                          {' '}
                          · balance after{' '}
                          <span className={cn('tabular-nums', exceedsBalance && 'text-rose-600 dark:text-rose-400')}>
                            {formatMoney(fromAccount.availableMinor - amountMinor, currency)}
                          </span>
                        </>
                      ) : null}
                    </>
                  ) : (
                    'Up to 2 decimal places, e.g. 1250.50'
                  )}
                </p>
                {exceedsBalance ? (
                  <p className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                    <CircleAlert className="size-3.5" aria-hidden="true" />
                    More than your available balance. The ledger will reject it (INSUFFICIENT_FUNDS).
                  </p>
                ) : null}
                <FieldError id="amount-error" message={formState.errors.amount?.message} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="description">
                  Description <span className="font-normal text-muted-foreground">(optional)</span>
                </Label>
                <Input
                  id="description"
                  maxLength={140}
                  placeholder="What is it for?"
                  className="h-11"
                  aria-invalid={!!formState.errors.description}
                  aria-describedby="description-error"
                  {...register('description')}
                />
                <p className="text-right text-xs text-muted-foreground tabular-nums">{(values.description ?? '').length}/140</p>
                <FieldError id="description-error" message={formState.errors.description?.message} />
              </div>
            </div>

            {/* Advanced demo device context */}
            <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen} className="rounded-lg border bg-muted/30">
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-3 rounded-lg px-4 py-3 text-left text-sm font-medium focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <span className="flex items-center gap-2">
                    <SlidersHorizontal className="size-4 text-muted-foreground" aria-hidden="true" />
                    Advanced (demo device context)
                  </span>
                  <ChevronDown className={cn('size-4 text-muted-foreground transition-transform', advancedOpen && 'rotate-180')} aria-hidden="true" />
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent className="space-y-4 border-t px-4 py-4">
                <p className="text-xs text-muted-foreground">
                  In production a device-fingerprinting SDK supplies these signals. Here you can set them to trigger fraud rules, e.g.
                  country <code className="font-mono">KP</code> (blocked) or a fresh device ID.
                </p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="channel">Channel</Label>
                    <Controller
                      control={control}
                      name="channel"
                      render={({ field }) => (
                        <Select value={field.value} onValueChange={field.onChange}>
                          <SelectTrigger id="channel">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {CHANNELS.map((channel) => (
                              <SelectItem key={channel} value={channel}>
                                {CHANNEL_LABELS[channel]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="deviceId">Device ID</Label>
                    <div className="flex gap-2">
                      <Input
                        id="deviceId"
                        placeholder="dev-7f3a9c"
                        className="font-mono text-[13px]"
                        aria-invalid={!!formState.errors.deviceId}
                        {...register('deviceId')}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        onClick={() => setValue('deviceId', randomDeviceId(), { shouldValidate: true })}
                        aria-label="Generate a new device ID"
                        title="New device"
                      >
                        <Shuffle aria-hidden="true" />
                      </Button>
                    </div>
                    <FieldError message={formState.errors.deviceId?.message} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="country">Country</Label>
                    <Input
                      id="country"
                      placeholder="IN"
                      maxLength={2}
                      className="font-mono uppercase"
                      aria-invalid={!!formState.errors.country}
                      {...register('country')}
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {['IN', 'US', 'GB', ...DEFAULT_BLOCKED_COUNTRIES.slice(0, 2)].map((code) => (
                        <button
                          key={code}
                          type="button"
                          onClick={() => setValue('country', code, { shouldValidate: true })}
                          className={cn(
                            'rounded-md border px-2 py-0.5 font-mono text-[11px] transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none',
                            DEFAULT_BLOCKED_COUNTRIES.includes(code) && 'border-rose-300 text-rose-700 dark:border-rose-400/40 dark:text-rose-300',
                            (values.country ?? '').toUpperCase() === code && 'bg-accent',
                          )}
                          title={countryName(code)}
                        >
                          {code}
                        </button>
                      ))}
                    </div>
                    <FieldError message={formState.errors.country?.message} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="ipAddress">IP address</Label>
                    <Input
                      id="ipAddress"
                      placeholder="49.36.10.20"
                      className="font-mono text-[13px]"
                      aria-invalid={!!formState.errors.ipAddress}
                      {...register('ipAddress')}
                    />
                    <FieldError message={formState.errors.ipAddress?.message} />
                  </div>
                </div>
              </CollapsibleContent>
            </Collapsible>

            {submitError ? (
              <Alert variant="destructive">
                <CircleAlert aria-hidden="true" />
                <AlertTitle>{submitError.title}</AlertTitle>
                <AlertDescription>
                  <p>
                    {submitError.detail ??
                      (submitError.isNetworkError ? 'We could not reach PayGuard.' : 'The payment was not accepted.')}
                  </p>
                  {submitError.correlationId ? <p className="font-mono text-xs">Ref {submitError.correlationId}</p> : null}
                  {isRetryableSubmit(submitError) ? (
                    <Button type="button" variant="outline" size="sm" className="mt-1" onClick={retrySameSubmission} loading={mutation.isPending}>
                      <RefreshCw aria-hidden="true" />
                      Retry safely (same Idempotency-Key)
                    </Button>
                  ) : null}
                </AlertDescription>
              </Alert>
            ) : null}

            <div className="flex flex-col-reverse gap-3 border-t pt-5 sm:flex-row sm:items-center sm:justify-between">
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
                <KeyRound className="size-3.5" aria-hidden="true" />
                {activeKey ? (
                  <>
                    Idempotency-Key <code className="font-mono text-foreground/80">{activeKey}</code>
                  </>
                ) : (
                  'A unique Idempotency-Key makes retries safe: you are never charged twice.'
                )}
              </p>
              <Button type="submit" size="lg" loading={mutation.isPending} disabled={!currency}>
                {mutation.isPending ? null : <Send aria-hidden="true" />}
                {mutation.isPending ? (mutation.failureCount > 0 ? `Retrying (${mutation.failureCount})…` : 'Sending…') : 'Send payment'}
              </Button>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <SummaryCard
            fromLabel={fromAccount ? `${fromAccount.currency} ${accountRef(fromAccount)}` : '—'}
            payeeLabel={
              payee?.displayName ??
              (values.toAccountId
                ? isUuid(values.toAccountId)
                  ? maskAccountId(values.toAccountId)
                  : String(values.toAccountId).toUpperCase()
                : '—')
            }
            payeeCategory={
              payee
                ? [payee.accountNumber, payee.type === 'MERCHANT' ? mccLabel(payee.merchantCategory) : 'Personal account']
                    .filter(Boolean)
                    .join(' · ')
                : null
            }
            amount={amountMinor !== null && currency ? formatMoney(amountMinor, currency) : '—'}
            channel={values.channel ? CHANNEL_LABELS[values.channel] : 'Web'}
            country={values.country ? countryName(values.country) : 'Detected automatically'}
          />
          <WhatHappensNext />
        </div>
      </form>
    </>
  );
}

function FieldError({ id, message }: { id?: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="flex items-center gap-1.5 text-xs font-medium text-rose-600 dark:text-rose-400" role="alert">
      <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" />
      {message}
    </p>
  );
}

function SummaryCard(props: {
  fromLabel: string;
  payeeLabel: string;
  payeeCategory: string | null;
  amount: string;
  channel: string;
  country: string;
}) {
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Summary</CardTitle>
          <CardDescription>Check the details before you send</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <dl className="space-y-3 text-sm">
          <SummaryRow label="From" value={props.fromLabel} mono />
          <SummaryRow label="To" value={props.payeeLabel} sub={props.payeeCategory} />
          <SummaryRow label="Channel" value={props.channel} />
          <SummaryRow label="Country" value={props.country} />
          <div className="flex items-baseline justify-between border-t pt-3">
            <dt className="text-muted-foreground">Amount</dt>
            <dd className="text-xl font-semibold tracking-tight tabular-nums">{props.amount}</dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}

function SummaryRow({ label, value, sub, mono }: { label: string; value: string; sub?: string | null; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right">
        <span className={cn('block truncate font-medium', mono && 'font-mono text-xs')}>{value}</span>
        {sub ? <span className="block text-xs text-muted-foreground">{sub}</span> : null}
      </dd>
    </div>
  );
}

function WhatHappensNext() {
  const steps = [
    { icon: Lock, title: 'Funds reserved', text: 'The ledger places a hold so the money cannot be spent twice.' },
    { icon: Zap, title: 'Fraud screening', text: 'XGBoost + Isolation Forest + rules score it in milliseconds.' },
    { icon: ShieldCheck, title: 'Settle or review', text: 'Low risk settles; unusual payments wait for an analyst.' },
  ];
  return (
    <Card className="bg-linear-to-b from-accent/50 to-card">
      <CardHeader>
        <CardTitle>What happens next</CardTitle>
      </CardHeader>
      <CardContent>
        <ol className="space-y-3">
          {steps.map((step) => (
            <li key={step.title} className="flex gap-3">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-card text-primary shadow-xs ring-1 ring-border">
                <step.icon className="size-3.5" aria-hidden="true" />
              </span>
              <div>
                <p className="text-sm font-medium">{step.title}</p>
                <p className="text-xs text-muted-foreground">{step.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
