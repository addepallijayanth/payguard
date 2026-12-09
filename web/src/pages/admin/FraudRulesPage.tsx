import { useEffect, useState, type KeyboardEvent } from 'react';
import { Controller, useFieldArray, useForm, useWatch, type FieldPath } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { z } from 'zod';
import { CircleAlert, Code, Globe, Plus, RotateCcw, Save, Scale, ShieldCheck, Trash2, X } from 'lucide-react';
import { isApiError } from '@/api/client';
import { getFraudRules, updateFraudRules } from '@/api/fraud';
import { queryKeys } from '@/api/queryKeys';
import type { FraudRules } from '@/api/types';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/misc';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { PageHeader } from '@/components/shared/PageHeader';
import { ErrorState } from '@/components/shared/states';
import { countryName, RULE_VARIABLES, ruleLabel } from '@/lib/labels';
import { cn } from '@/lib/utils';

const PROBABILITY = /^(0(\.\d{1,4})?|1(\.0{1,4})?|\.\d{1,4})$/;

function balancedParentheses(expression: string): boolean {
  let depth = 0;
  for (const char of expression) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

const ruleSchema = z.object({
  ruleId: z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,63}$/, 'Use UPPER_SNAKE_CASE, 2–64 characters'),
  description: z.string().trim().min(3, 'Describe what the rule catches').max(200, 'Keep it under 200 characters'),
  when: z
    .string()
    .trim()
    .min(1, 'Enter a condition')
    .max(500, 'Keep the expression under 500 characters')
    .refine(balancedParentheses, 'Parentheses are not balanced'),
  action: z.string().min(1, 'Choose an action'),
  enabled: z.boolean(),
});

const rulesFormSchema = z
  .object({
    review: z.string().trim().regex(PROBABILITY, 'A number from 0 to 1 (up to 4 decimals)'),
    decline: z.string().trim().regex(PROBABILITY, 'A number from 0 to 1 (up to 4 decimals)'),
    blockedCountries: z.array(z.string().regex(/^[A-Z]{2}$/, 'Use ISO 3166-1 alpha-2 codes')).max(60, 'At most 60 countries'),
    rules: z.array(ruleSchema).max(100, 'At most 100 rules'),
  })
  .superRefine((values, ctx) => {
    const review = Number(values.review);
    const decline = Number(values.decline);
    if (Number.isFinite(review) && Number.isFinite(decline) && review >= decline) {
      ctx.addIssue({ code: 'custom', path: ['decline'], message: 'The decline threshold must be higher than the review threshold' });
    }
    const seen = new Map<string, number>();
    values.rules.forEach((rule, index) => {
      const id = rule.ruleId.trim();
      if (seen.has(id)) ctx.addIssue({ code: 'custom', path: ['rules', index, 'ruleId'], message: 'Rule ids must be unique' });
      else seen.set(id, index);
    });
  });

type RulesFormValues = z.infer<typeof rulesFormSchema>;

function toForm(data: FraudRules): RulesFormValues {
  return {
    review: String(data.thresholds?.review ?? 0.3),
    decline: String(data.thresholds?.decline ?? 0.8),
    blockedCountries: [...(data.blockedCountries ?? [])].map((c) => c.toUpperCase()),
    rules: (data.rules ?? []).map((r) => ({
      ruleId: r.id,
      description: r.description ?? '',
      when: r.when ?? '',
      action: r.action ?? 'REVIEW',
      enabled: r.enabled ?? true,
    })),
  };
}

function toPayload(values: RulesFormValues, version: FraudRules['version']): FraudRules {
  return {
    version,
    thresholds: { review: Number(values.review), decline: Number(values.decline) },
    blockedCountries: values.blockedCountries,
    rules: values.rules.map((r) => ({
      id: r.ruleId.trim(),
      description: r.description.trim(),
      when: r.when.trim(),
      action: r.action,
      enabled: r.enabled,
    })),
  };
}

/** Map server field paths ("rules[2].when", "thresholds.review") onto form paths. */
function toFormPath(field: string): FieldPath<RulesFormValues> | null {
  let path = field.replace(/\[(\d+)\]/g, '.$1');
  if (path.startsWith('thresholds.')) path = path.slice('thresholds.'.length);
  if (/^blockedCountries\.\d+$/.test(path)) path = 'blockedCountries';
  path = path.replace(/^rules\.(\d+)\.id$/, 'rules.$1.ruleId');
  if (/^(review|decline|blockedCountries|rules)$/.test(path) || /^rules\.\d+\.(ruleId|description|when|action|enabled)$/.test(path)) {
    return path as FieldPath<RulesFormValues>;
  }
  return null;
}

export default function FraudRulesPage() {
  const queryClient = useQueryClient();
  const rules = useQuery({ queryKey: queryKeys.fraud.rules(), queryFn: ({ signal }) => getFraudRules(signal) });
  const [unmappedErrors, setUnmappedErrors] = useState<string[]>([]);

  const form = useForm<RulesFormValues>({
    resolver: zodResolver(rulesFormSchema),
    defaultValues: { review: '0.3', decline: '0.8', blockedCountries: [], rules: [] },
    mode: 'onChange',
  });
  const { control, register, handleSubmit, reset, setError, formState } = form;
  const { fields, append, remove } = useFieldArray({ control, name: 'rules' });
  const review = useWatch({ control, name: 'review' });
  const decline = useWatch({ control, name: 'decline' });

  useEffect(() => {
    if (rules.data && !form.formState.isDirty) reset(toForm(rules.data));
  }, [rules.data, reset, form.formState.isDirty]);

  const save = useMutation({
    mutationFn: (values: RulesFormValues) => updateFraudRules(toPayload(values, rules.data?.version ?? 1)),
    meta: { silent: true },
    onSuccess: (saved, values) => {
      const next = saved && typeof saved === 'object' && Array.isArray(saved.rules) ? saved : toPayload(values, rules.data?.version ?? 1);
      queryClient.setQueryData(queryKeys.fraud.rules(), next);
      reset(toForm(next));
      setUnmappedErrors([]);
      toast.success(`Rules published${next.version !== undefined ? ` (version ${String(next.version)})` : ''}`, {
        description: 'Validated server-side and hot-reloaded on every fraud-service instance.',
      });
    },
    onError: (error) => {
      if (!isApiError(error)) return;
      const leftovers: string[] = [];
      for (const fieldError of error.fieldErrors) {
        const path = toFormPath(fieldError.field);
        if (path) setError(path, { type: 'server', message: fieldError.message });
        else leftovers.push(`${fieldError.field}: ${fieldError.message}`);
      }
      setUnmappedErrors(leftovers);
    },
  });

  const reviewNum = Number(review);
  const declineNum = Number(decline);
  const thresholdsValid = PROBABILITY.test(review ?? '') && PROBABILITY.test(decline ?? '') && reviewNum < declineNum;
  const saveError = save.error;

  if (rules.isLoading) {
    return (
      <>
        <PageHeader title="Fraud rules" />
        <div className="grid gap-6 lg:grid-cols-3">
          <Skeleton className="h-[520px] rounded-xl lg:col-span-2" />
          <Skeleton className="h-80 rounded-xl" />
        </div>
      </>
    );
  }
  if (rules.error) {
    return (
      <>
        <PageHeader title="Fraud rules" />
        <Card>
          <ErrorState error={rules.error} title="Rules could not be loaded" onRetry={() => void rules.refetch()} />
        </Card>
      </>
    );
  }

  return (
    <form onSubmit={handleSubmit((values) => save.mutate(values))} noValidate>
      <PageHeader
        title="Fraud rules"
        description="Deterministic rules run alongside the ML model. Changes are validated as a safe expression AST (no eval) and hot-reloaded on all instances."
        eyebrow={
          <>
            <Badge tone="primary">Version {String(rules.data?.version ?? '—')}</Badge>
            {formState.isDirty ? <Badge tone="warning">Unsaved changes</Badge> : <Badge tone="success">In sync</Badge>}
          </>
        }
        actions={
          <>
            <Button type="button" variant="outline" disabled={!formState.isDirty || save.isPending} onClick={() => rules.data && reset(toForm(rules.data))}>
              <RotateCcw aria-hidden="true" /> Discard
            </Button>
            <Button type="submit" loading={save.isPending} disabled={!formState.isDirty}>
              <Save aria-hidden="true" /> Save &amp; publish
            </Button>
          </>
        }
      />

      {saveError ? (
        <Alert variant="destructive" className="mb-6">
          <CircleAlert aria-hidden="true" />
          <AlertTitle>{isApiError(saveError) ? saveError.title : 'Save failed'}</AlertTitle>
          <AlertDescription>
            <p>{isApiError(saveError) ? (saveError.detail ?? 'The rules were rejected.') : saveError.message}</p>
            {unmappedErrors.length > 0 ? (
              <ul className="list-disc pl-4 font-mono text-xs">
                {unmappedErrors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            ) : null}
            {isApiError(saveError) && saveError.correlationId ? <p className="font-mono text-xs">Ref {saveError.correlationId}</p> : null}
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Scale className="size-4 text-muted-foreground" aria-hidden="true" /> Decision thresholds
                </CardTitle>
                <CardDescription>Final score ≥ decline → DECLINE; rule REVIEW or score ≥ review → REVIEW; otherwise APPROVE</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="review">Review at score ≥</Label>
                  <Input id="review" inputMode="decimal" className="font-mono" aria-invalid={!!formState.errors.review} {...register('review')} />
                  <FieldMessage message={formState.errors.review?.message} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="decline">Decline at score ≥</Label>
                  <Input id="decline" inputMode="decimal" className="font-mono" aria-invalid={!!formState.errors.decline} {...register('decline')} />
                  <FieldMessage message={formState.errors.decline?.message} />
                </div>
              </div>
              <div aria-hidden="true" className="space-y-1">
                <div className="flex h-3 overflow-hidden rounded-full bg-muted">
                  {thresholdsValid ? (
                    <>
                      <span className="bg-emerald-500" style={{ width: `${reviewNum * 100}%` }} />
                      <span className="bg-amber-500" style={{ width: `${(declineNum - reviewNum) * 100}%` }} />
                      <span className="flex-1 bg-rose-500" />
                    </>
                  ) : null}
                </div>
                <div className="flex justify-between text-[11px] text-muted-foreground">
                  <span>0 · approve</span>
                  <span>review</span>
                  <span>decline · 1</span>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Globe className="size-4 text-muted-foreground" aria-hidden="true" /> Blocked countries
                </CardTitle>
                <CardDescription>
                  Used by <code className="font-mono">country in blocked_countries</code>; payments from these countries are declined
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <Controller
                control={control}
                name="blockedCountries"
                render={({ field, fieldState }) => (
                  <CountryChips value={field.value} onChange={field.onChange} error={fieldState.error?.message} />
                )}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-2">
                  <ShieldCheck className="size-4 text-muted-foreground" aria-hidden="true" /> Rules
                </CardTitle>
                <CardDescription>{fields.length} rule{fields.length === 1 ? '' : 's'} · evaluated on every payment</CardDescription>
              </div>
              <CardAction>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    append({ ruleId: `CUSTOM_RULE_${fields.length + 1}`, description: '', when: '', action: 'REVIEW', enabled: true }, { shouldFocus: true })
                  }
                >
                  <Plus aria-hidden="true" /> Add rule
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent className="space-y-4">
              {typeof formState.errors.rules?.message === 'string' ? <FieldMessage message={formState.errors.rules.message} /> : null}
              {fields.length === 0 ? <p className="text-sm text-muted-foreground">No rules: decisions rely on the model score alone.</p> : null}
              {fields.map((field, index) => {
                const errors = formState.errors.rules?.[index];
                return (
                  <fieldset key={field.id} className="space-y-3 rounded-lg border bg-muted/20 p-4">
                    <legend className="sr-only">Rule {index + 1}</legend>
                    <div className="flex flex-wrap items-start gap-3">
                      <div className="min-w-48 flex-1 space-y-1.5">
                        <Label htmlFor={`rules.${index}.ruleId`} className="text-xs">
                          Rule id
                        </Label>
                        <Input
                          id={`rules.${index}.ruleId`}
                          className="font-mono text-[13px] uppercase"
                          aria-invalid={!!errors?.ruleId}
                          {...register(`rules.${index}.ruleId`, {
                            setValueAs: (v: string) => (typeof v === 'string' ? v.toUpperCase() : v),
                          })}
                        />
                        <FieldMessage message={errors?.ruleId?.message} />
                      </div>
                      <div className="w-36 space-y-1.5">
                        <Label className="text-xs">Action</Label>
                        <Controller
                          control={control}
                          name={`rules.${index}.action`}
                          render={({ field: actionField }) => (
                            <Select value={actionField.value} onValueChange={actionField.onChange}>
                              <SelectTrigger aria-label={`Action for rule ${index + 1}`}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {Array.from(new Set(['REVIEW', 'DECLINE', actionField.value].filter(Boolean))).map((action) => (
                                  <SelectItem key={action} value={action}>
                                    {action}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs">Enabled</Label>
                        <Controller
                          control={control}
                          name={`rules.${index}.enabled`}
                          render={({ field: enabledField }) => (
                            <div className="flex h-9 items-center">
                              <Switch
                                checked={enabledField.value}
                                onCheckedChange={enabledField.onChange}
                                aria-label={`Enable rule ${index + 1}`}
                              />
                            </div>
                          )}
                        />
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="mt-5 text-muted-foreground hover:text-destructive"
                        onClick={() => remove(index)}
                        aria-label={`Delete rule ${index + 1}`}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`rules.${index}.description`} className="text-xs">
                        Description
                      </Label>
                      <Input id={`rules.${index}.description`} aria-invalid={!!errors?.description} {...register(`rules.${index}.description`)} />
                      <FieldMessage message={errors?.description?.message} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`rules.${index}.when`} className="text-xs">
                        When (expression)
                      </Label>
                      <Textarea
                        id={`rules.${index}.when`}
                        rows={2}
                        spellCheck={false}
                        className="min-h-14 font-mono text-[13px]"
                        aria-invalid={!!errors?.when}
                        {...register(`rules.${index}.when`)}
                      />
                      <FieldMessage message={errors?.when?.message} />
                    </div>
                  </fieldset>
                );
              })}
            </CardContent>
          </Card>
        </div>

        <ExpressionHelp />
      </div>
    </form>
  );
}

function FieldMessage({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400">
      <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" />
      {message}
    </p>
  );
}

function CountryChips({ value, onChange, error }: { value: string[]; onChange: (next: string[]) => void; error?: string }) {
  const [draft, setDraft] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const add = () => {
    const codes = draft
      .split(/[\s,;]+/)
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean);
    if (codes.length === 0) return;
    const invalid = codes.filter((c) => !/^[A-Z]{2}$/.test(c));
    const next = [...value];
    for (const code of codes) if (/^[A-Z]{2}$/.test(code) && !next.includes(code)) next.push(code);
    onChange(next);
    setDraft('');
    setLocalError(invalid.length > 0 ? `Ignored invalid code${invalid.length > 1 ? 's' : ''}: ${invalid.join(', ')}` : null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      add();
    } else if (event.key === 'Backspace' && draft === '' && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  };

  return (
    <div className="space-y-2">
      <div className={cn('flex min-h-11 flex-wrap items-center gap-1.5 rounded-md border bg-card p-2', error && 'border-destructive')}>
        {value.map((code) => (
          <Badge key={code} tone="danger" className="gap-1 pr-1 font-mono">
            <span title={countryName(code)}>{code}</span>
            <button
              type="button"
              onClick={() => onChange(value.filter((c) => c !== code))}
              className="rounded-sm p-0.5 hover:bg-rose-200/60 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none dark:hover:bg-rose-400/20"
              aria-label={`Remove ${countryName(code)}`}
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </Badge>
        ))}
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={add}
          placeholder={value.length === 0 ? 'Type a code like KP and press Enter' : 'Add…'}
          className="min-w-24 flex-1 bg-transparent px-1 font-mono text-sm uppercase outline-none placeholder:normal-case placeholder:font-sans placeholder:text-muted-foreground"
          aria-label="Add a blocked country code"
          maxLength={40}
        />
      </div>
      {localError ? <p className="text-xs text-amber-700 dark:text-amber-400">{localError}</p> : null}
      {error ? <FieldMessage message={error} /> : null}
    </div>
  );
}

function ExpressionHelp() {
  const examples = [
    { id: 'VELOCITY_BURST', when: 'velocity_1m > 5' },
    { id: 'LARGE_AMOUNT_NEW_BENEFICIARY', when: 'amount_to_avg_ratio > 10 and is_new_beneficiary == 1' },
    { id: 'BLOCKED_COUNTRY', when: 'country in blocked_countries' },
    { id: 'DEVICE_MULE_RING', when: 'device_account_count >= 4' },
  ];
  return (
    <Card className="h-fit lg:sticky lg:top-20">
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <Code className="size-4 text-muted-foreground" aria-hidden="true" /> Expression reference
          </CardTitle>
          <CardDescription>Python-like boolean expressions, parsed into a safe AST</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        <div>
          <h4 className="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">Operators</h4>
          <div className="flex flex-wrap gap-1.5 font-mono text-xs">
            {['and', 'or', 'not', '==', '!=', '>', '>=', '<', '<=', 'in', '( )'].map((op) => (
              <code key={op} className="rounded bg-muted px-1.5 py-0.5">
                {op}
              </code>
            ))}
          </div>
        </div>
        <div>
          <h4 className="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">Variables</h4>
          <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto font-mono text-[11px]">
            {RULE_VARIABLES.map((v) => (
              <code key={v} className="rounded border bg-card px-1.5 py-0.5">
                {v}
              </code>
            ))}
          </div>
        </div>
        <div>
          <h4 className="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">Examples</h4>
          <ul className="space-y-2">
            {examples.map((e) => (
              <li key={e.id}>
                <p className="text-xs font-medium">{ruleLabel(e.id)}</p>
                <code className="block rounded bg-muted px-2 py-1 font-mono text-[11px]">{e.when}</code>
              </li>
            ))}
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}
