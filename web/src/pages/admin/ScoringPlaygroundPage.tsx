import { useMemo, useState, type ReactNode } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { z } from 'zod';
import { CircleAlert, Copy, FlaskConical, History, Play, Shuffle, Sparkles, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { getAccountByNumber } from '@/api/accounts';
import { isApiError } from '@/api/client';
import { scoreRisk } from '@/api/fraud';
import { queryKeys } from '@/api/queryKeys';
import type { RiskScored, ScoreRiskRequest } from '@/api/types';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { DecisionBadge } from '@/components/shared/badges';
import { PageHeader } from '@/components/shared/PageHeader';
import { ReasonBars, RiskGauge, RulesList } from '@/components/shared/risk';
import { EmptyState } from '@/components/shared/states';
import { CHANNEL_VALUES, isValidIp } from '@/features/payments/sendMoneySchema';
import { useMerchants, useThresholds } from '@/hooks/queries';
import { copyToClipboard } from '@/lib/clipboard';
import { formatDuration, formatScore, formatTime } from '@/lib/format';
import { CHANNEL_LABELS, featureDescription, mccLabel } from '@/lib/labels';
import { formatMoney, parseAmountToMinor, SUPPORTED_CURRENCIES } from '@/lib/money';
import { notifyError } from '@/lib/notify';
import { cn, isAccountNumber, isUuid, normalizeAccountNumber } from '@/lib/utils';
import { randomDeviceId, uuid } from '@/lib/uuid';

// Accounts are entered by account number (PG-000-01-IN); an internal id is still accepted.
const accountField = z
  .string()
  .trim()
  .refine((v) => isAccountNumber(v) || isUuid(v), 'Enter an account number, e.g. PG-000-01-IN');

const schema = z
  .object({
    customerId: z.string().trim().min(1, 'Required').max(64, 'Too long'),
    fromAccountId: accountField,
    toAccountId: accountField,
    amount: z.string().trim().min(1, 'Enter an amount'),
    currency: z.enum(SUPPORTED_CURRENCIES),
    channel: z.enum(CHANNEL_VALUES),
    merchantCategory: z
      .string()
      .trim()
      .refine((v) => v === '' || /^\d{4}$/.test(v), 'A 4-digit MCC, or empty for person to person'),
    deviceId: z.string().trim().max(64, 'Up to 64 characters'),
    ipAddress: z
      .string()
      .trim()
      .refine((v) => v === '' || isValidIp(v), 'Enter a valid IPv4 or IPv6 address'),
    country: z
      .string()
      .trim()
      .refine((v) => v === '' || /^[A-Za-z]{2}$/.test(v), 'Use a 2-letter ISO code'),
    initiatedAt: z.string().min(1, 'Required'),
  })
  .superRefine((values, ctx) => {
    const minor = parseAmountToMinor(values.amount, values.currency);
    if (minor === null) ctx.addIssue({ code: 'custom', path: ['amount'], message: 'Enter a valid amount (up to 2 decimals)' });
    else if (minor <= 0) ctx.addIssue({ code: 'custom', path: ['amount'], message: 'Must be greater than zero' });
    if (Number.isNaN(new Date(values.initiatedAt).getTime())) {
      ctx.addIssue({ code: 'custom', path: ['initiatedAt'], message: 'Enter a valid date and time' });
    }
  });

type ScoreFormValues = z.infer<typeof schema>;

const localNow = () => format(new Date(), "yyyy-MM-dd'T'HH:mm");
const todayAt = (hour: number) => {
  const d = new Date();
  d.setHours(hour, 0, 0, 0);
  return format(d, "yyyy-MM-dd'T'HH:mm");
};

// Seed accounts: Sanidhya Sharma (main customer) and Ananya Iyer (simulator customer).
const SANIDHYA_INR = 'PG-000-01-IN';
const ANANYA_INR = 'PG-000-07-IN';

interface Preset {
  id: string;
  label: string;
  hint: string;
  values: () => Partial<ScoreFormValues>;
}

const PRESETS: Preset[] = [
  {
    id: 'grocery',
    label: 'Everyday grocery',
    hint: 'Known customer, low-risk merchant, home country',
    values: () => ({
      customerId: 'sanidhya-s',
      fromAccountId: SANIDHYA_INR,
      toAccountId: 'PGM-000-01-IN',
      amount: '850.00',
      merchantCategory: '5411',
      channel: 'WEB',
      country: 'IN',
      deviceId: 'dev-sanidhya-laptop',
      initiatedAt: localNow(),
    }),
  },
  {
    id: 'crypto',
    label: 'Crypto at 3 AM',
    hint: 'Crypto exchange via API from a new device at an unusual hour',
    values: () => ({
      customerId: 'ananya-i',
      fromAccountId: ANANYA_INR,
      toAccountId: 'PGM-000-10-IN',
      amount: '48000.00',
      merchantCategory: '6051',
      channel: 'API',
      country: 'IN',
      deviceId: randomDeviceId(),
      initiatedAt: todayAt(3),
    }),
  },
  {
    id: 'blocked',
    label: 'Blocked country',
    hint: 'BLOCKED_COUNTRY rule forces DECLINE',
    values: () => ({
      customerId: 'sanidhya-s',
      fromAccountId: SANIDHYA_INR,
      toAccountId: 'PGM-000-02-IN',
      amount: '250.00',
      merchantCategory: '5814',
      channel: 'WEB',
      country: 'KP',
      initiatedAt: localNow(),
    }),
  },
  {
    id: 'giftcards',
    label: 'Round gift-card amount',
    hint: 'Structuring signal at a high-risk digital-goods merchant',
    values: () => ({
      customerId: 'ananya-i',
      fromAccountId: ANANYA_INR,
      toAccountId: 'PGM-000-08-IN',
      amount: '20000.00',
      merchantCategory: '5815',
      channel: 'MOBILE',
      country: 'IN',
      deviceId: randomDeviceId(),
      initiatedAt: localNow(),
    }),
  },
  {
    id: 'highvalue',
    label: 'High value',
    hint: 'amount_major > 500000 triggers the HIGH_VALUE review rule',
    values: () => ({
      customerId: 'sanidhya-s',
      fromAccountId: SANIDHYA_INR,
      toAccountId: 'PGM-000-07-IN',
      amount: '750000.00',
      merchantCategory: '5944',
      channel: 'WEB',
      country: 'IN',
      initiatedAt: localNow(),
    }),
  },
];

interface Run {
  id: string;
  label: string;
  at: number;
  request: ScoreRiskRequest;
  result: RiskScored;
}

const DEFAULTS: ScoreFormValues = {
  customerId: 'sanidhya-s',
  fromAccountId: SANIDHYA_INR,
  toAccountId: 'PGM-000-01-IN',
  amount: '850.00',
  currency: 'INR',
  channel: 'WEB',
  merchantCategory: '5411',
  deviceId: '',
  ipAddress: '',
  country: 'IN',
  initiatedAt: localNow(),
};

export default function ScoringPlaygroundPage() {
  const queryClient = useQueryClient();
  const merchants = useMerchants();
  const thresholds = useThresholds();
  const [runs, setRuns] = useState<Run[]>([]);
  const [selectedRun, setSelectedRun] = useState<string | null>(null);
  const [presetLabel, setPresetLabel] = useState('Custom');

  const form = useForm<ScoreFormValues>({ resolver: zodResolver(schema), defaultValues: DEFAULTS, mode: 'onTouched' });
  const { control, register, handleSubmit, setValue, getValues, reset, formState } = form;

  // ScoreRisk carries the internal account ids: swap account numbers for them (cached per number).
  const resolveAccountId = async (value: string): Promise<string> => {
    const trimmed = value.trim();
    if (!isAccountNumber(trimmed)) return trimmed;
    const accountNumber = normalizeAccountNumber(trimmed);
    const account = await queryClient.fetchQuery({
      queryKey: queryKeys.accounts.byNumber(accountNumber),
      queryFn: ({ signal }) => getAccountByNumber(accountNumber, signal),
      staleTime: Infinity,
      meta: { silent: true },
    });
    return account.id;
  };

  const toRequest = async (values: ScoreFormValues): Promise<ScoreRiskRequest> => ({
    paymentId: uuid(),
    customerId: values.customerId.trim(),
    fromAccountId: await resolveAccountId(values.fromAccountId),
    toAccountId: await resolveAccountId(values.toAccountId),
    amountMinor: parseAmountToMinor(values.amount, values.currency) ?? 0,
    currency: values.currency,
    channel: values.channel,
    merchantCategory: values.merchantCategory.trim() || null,
    deviceId: values.deviceId.trim() || null,
    ipAddress: values.ipAddress.trim() || null,
    country: values.country.trim() ? values.country.trim().toUpperCase() : null,
    initiatedAt: new Date(values.initiatedAt).toISOString(),
  });

  const score = useMutation({
    mutationFn: async (values: ScoreFormValues) => {
      const request = await toRequest(values);
      return { request, result: await scoreRisk(request) };
    },
    meta: { silent: true },
    onSuccess: ({ request, result }) => {
      const run: Run = { id: uuid(), label: presetLabel, at: Date.now(), request, result };
      setRuns((previous) => [run, ...previous].slice(0, 8));
      setSelectedRun(run.id);
    },
  });

  const applyPreset = (preset: Preset) => {
    const values: ScoreFormValues = { ...DEFAULTS, deviceId: '', ipAddress: '', ...preset.values() };
    reset(values);
    setPresetLabel(preset.label);
  };

  const current = useMemo(() => runs.find((r) => r.id === selectedRun) ?? runs[0] ?? null, [runs, selectedRun]);
  const error = score.error;

  const copyPayload = async () => {
    try {
      const ok = await copyToClipboard(JSON.stringify(await toRequest(getValues()), null, 2));
      if (ok) toast.success('ScoreRisk payload copied');
    } catch (failure) {
      notifyError(failure, { fallbackTitle: "Couldn't build the payload" });
    }
  };

  return (
    <>
      <PageHeader
        title="Scoring playground"
        description="Build a ScoreRisk payload and score it as a dry run (velocity state is not updated). Change one signal at a time to see how the decision moves."
      />

      <div className="mb-6 flex flex-wrap gap-2" role="group" aria-label="Presets">
        {PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => applyPreset(preset)}
            className="group rounded-lg border bg-card px-3 py-2 text-left shadow-xs transition-all hover:-translate-y-px hover:border-primary/40 hover:shadow-sm focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <span className="flex items-center gap-1.5 text-sm font-medium">
              <Sparkles className="size-3.5 text-primary" aria-hidden="true" /> {preset.label}
            </span>
            <span className="block text-xs text-muted-foreground">{preset.hint}</span>
          </button>
        ))}
      </div>

      <div className="grid gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-2">
          <CardHeader>
            <div>
              <CardTitle className="flex items-center gap-2">
                <FlaskConical className="size-4 text-muted-foreground" aria-hidden="true" /> ScoreRisk payload
              </CardTitle>
              <CardDescription>
                Fields follow contracts/events/score-risk.schema.json; account numbers are sent as the internal account ids.
              </CardDescription>
            </div>
            <CardAction>
              <Button type="button" variant="ghost" size="sm" onClick={() => void copyPayload()}>
                <Copy aria-hidden="true" /> JSON
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={handleSubmit((values) => score.mutate(values))}
              onChange={() => setPresetLabel('Custom')}
              noValidate
              className="space-y-4"
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Customer id" error={formState.errors.customerId?.message} htmlFor="customerId">
                  <Input id="customerId" {...register('customerId')} />
                </Field>
                <Field label="Initiated at" error={formState.errors.initiatedAt?.message} htmlFor="initiatedAt">
                  <Input id="initiatedAt" type="datetime-local" {...register('initiatedAt')} />
                </Field>
              </div>
              <Field label="From account" error={formState.errors.fromAccountId?.message} htmlFor="fromAccountId">
                <Input id="fromAccountId" placeholder="PG-000-01-IN" className="font-mono text-[13px]" {...register('fromAccountId')} />
              </Field>
              <Field label="To account" error={formState.errors.toAccountId?.message} htmlFor="toAccountId">
                <Input id="toAccountId" placeholder="PGM-000-01-IN" className="font-mono text-[13px]" {...register('toAccountId')} />
                {merchants.data && merchants.data.length > 0 ? (
                  <Select
                    onValueChange={(id) => {
                      const merchant = merchants.data?.find((m) => m.id === id);
                      if (!merchant) return;
                      setValue('toAccountId', merchant.accountNumber || merchant.id, { shouldValidate: true });
                      setValue('merchantCategory', merchant.merchantCategory ?? '', { shouldValidate: true });
                      setPresetLabel('Custom');
                    }}
                  >
                    <SelectTrigger size="sm" className="mt-2" aria-label="Pick a merchant">
                      <SelectValue placeholder="…or pick a merchant" />
                    </SelectTrigger>
                    <SelectContent>
                      {merchants.data.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.displayName} · {m.merchantCategory ?? 'P2P'} {mccLabel(m.merchantCategory)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : null}
              </Field>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Amount" error={formState.errors.amount?.message} htmlFor="amount" className="sm:col-span-2">
                  <Input id="amount" inputMode="decimal" className="tabular-nums" {...register('amount')} />
                </Field>
                <Field label="Currency" htmlFor="currency">
                  <Controller
                    control={control}
                    name="currency"
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger id="currency">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {SUPPORTED_CURRENCIES.map((c) => (
                            <SelectItem key={c} value={c}>
                              {c}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                </Field>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Channel" htmlFor="channel">
                  <Controller
                    control={control}
                    name="channel"
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger id="channel">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {CHANNEL_VALUES.map((c) => (
                            <SelectItem key={c} value={c}>
                              {CHANNEL_LABELS[c]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                </Field>
                <Field label="Merchant category (MCC)" error={formState.errors.merchantCategory?.message} htmlFor="merchantCategory">
                  <Input id="merchantCategory" placeholder="P2P" className="font-mono" maxLength={4} {...register('merchantCategory')} />
                </Field>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Device id" error={formState.errors.deviceId?.message} htmlFor="deviceId">
                  <div className="flex gap-1.5">
                    <Input id="deviceId" className="font-mono text-[13px]" {...register('deviceId')} />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      onClick={() => setValue('deviceId', randomDeviceId(), { shouldValidate: true })}
                      aria-label="Generate a new device id"
                    >
                      <Shuffle aria-hidden="true" />
                    </Button>
                  </div>
                </Field>
                <Field label="Country" error={formState.errors.country?.message} htmlFor="country">
                  <Input id="country" maxLength={2} className="font-mono uppercase" {...register('country')} />
                </Field>
                <Field label="IP address" error={formState.errors.ipAddress?.message} htmlFor="ipAddress">
                  <Input id="ipAddress" className="font-mono text-[13px]" {...register('ipAddress')} />
                </Field>
              </div>
              <Button type="submit" className="w-full" size="lg" loading={score.isPending}>
                {score.isPending ? null : <Play aria-hidden="true" />}
                Score payment
              </Button>
              <p className="text-center text-xs text-muted-foreground">
                Scenario: <span className="font-medium text-foreground">{presetLabel}</span>
              </p>
            </form>
          </CardContent>
        </Card>

        <div className="space-y-6 xl:col-span-3">
          {error ? (
            <Alert variant="destructive">
              <CircleAlert aria-hidden="true" />
              <AlertTitle>{isApiError(error) ? error.title : 'Scoring failed'}</AlertTitle>
              <AlertDescription>
                <p>{isApiError(error) ? (error.detail ?? 'The fraud service rejected the payload.') : error.message}</p>
                {isApiError(error) && error.fieldErrors.length > 0 ? (
                  <ul className="list-disc pl-4 font-mono text-xs">
                    {error.fieldErrors.map((f) => (
                      <li key={`${f.field}-${f.message}`}>
                        {f.field}: {f.message}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : null}

          {current ? (
            <ResultCard run={current} thresholds={thresholds} />
          ) : (
            <Card>
              <EmptyState
                icon={Zap}
                title="No score yet"
                description="Pick a preset or edit the payload, then score it. Results stay here so you can compare what-if variations."
              />
            </Card>
          )}

          {runs.length > 1 ? (
            <Card className="gap-0 overflow-hidden">
              <CardHeader>
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <History className="size-4 text-muted-foreground" aria-hidden="true" /> Recent runs
                  </CardTitle>
                  <CardDescription>Select a run to compare</CardDescription>
                </div>
              </CardHeader>
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Time</TableHead>
                    <TableHead>Scenario</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead>Decision</TableHead>
                    <TableHead className="text-right">Score</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {runs.map((run) => (
                    <TableRow
                      key={run.id}
                      onClick={() => setSelectedRun(run.id)}
                      className={cn('cursor-pointer', current?.id === run.id && 'bg-accent/50')}
                      aria-selected={current?.id === run.id}
                    >
                      <TableCell className="font-mono text-xs text-muted-foreground">{formatTime(run.at)}</TableCell>
                      <TableCell>{run.label}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(run.request.amountMinor, run.request.currency)}</TableCell>
                      <TableCell>
                        <DecisionBadge decision={run.result.decision} />
                      </TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{formatScore(run.result.score, 3)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}

function Field({
  label,
  htmlFor,
  error,
  children,
  className,
}: {
  label: string;
  htmlFor: string;
  error?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label htmlFor={htmlFor} className="text-xs">
        {label}
      </Label>
      {children}
      {error ? (
        <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function ResultCard({ run, thresholds }: { run: Run; thresholds: { review: number; decline: number } }) {
  const { result, request } = run;
  const features = Object.entries(result.features ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-3">
            Decision <DecisionBadge decision={result.decision} className="px-2.5 py-1 text-sm" />
          </CardTitle>
          <CardDescription>
            {run.label} · {formatMoney(request.amountMinor, request.currency)} · scored in {formatDuration(result.latencyMs)} · model{' '}
            <code className="font-mono">{result.modelVersion}</code>
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid gap-6 md:grid-cols-[auto_1fr] md:items-start">
          <RiskGauge score={result.score} thresholds={thresholds} size={210} />
          <div className="space-y-5">
            <div>
              <h4 className="mb-3 text-xs font-semibold tracking-wider text-muted-foreground uppercase">Reasons</h4>
              <ReasonBars reasons={result.reasons} />
            </div>
            <div>
              <h4 className="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">Rules triggered</h4>
              <RulesList rules={result.rulesTriggered} />
            </div>
          </div>
        </div>
        {features.length > 0 ? (
          <div>
            <h4 className="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">Feature vector</h4>
            <div className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
              {features.map(([name, value]) => (
                <div key={name} className="flex items-center justify-between gap-3 border-b border-dashed py-1 text-xs" title={featureDescription(name)}>
                  <code className="truncate font-mono text-muted-foreground">{name}</code>
                  <span className={cn('font-mono font-medium tabular-nums', value > 0 && name.startsWith('is_') && 'text-amber-600 dark:text-amber-400')}>
                    {Number.isInteger(value) ? value : value.toFixed(4)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : null}
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Badge tone="outline">Dry run</Badge> The fraud engine&apos;s velocity counters and customer profile were not changed.
        </p>
      </CardContent>
    </Card>
  );
}
