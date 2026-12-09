import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { z } from 'zod';
import { CircleAlert, CircleCheck, ShieldX, Users } from 'lucide-react';
import { isApiError } from '@/api/client';
import { approveCase, declineCase } from '@/api/cases';
import { queryKeys } from '@/api/queryKeys';
import type { CaseResponse } from '@/api/types';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatMoney } from '@/lib/money';
import { shortId } from '@/lib/format';
import { cn } from '@/lib/utils';

const decisionSchema = z.object({
  note: z
    .string()
    .trim()
    .min(5, 'Add a short note (at least 5 characters) for the audit trail')
    .max(1000, 'Keep the note under 1,000 characters'),
  confirmedFraud: z.boolean(),
});

type DecisionValues = z.infer<typeof decisionSchema>;

const NOTE_TEMPLATES: Record<'approve' | 'decline', string[]> = {
  approve: [
    'Customer confirmed the payment on a verified call.',
    'Consistent with customer history; merchant is known.',
    'Device and location match recent legitimate activity.',
  ],
  decline: [
    'Customer did not recognise the payment.',
    'Pattern matches card testing / account takeover.',
    'Linked to devices used by other flagged accounts.',
  ],
};

interface DecisionDialogProps {
  kind: 'approve' | 'decline';
  caseItem: CaseResponse;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function DecisionDialog({ kind, caseItem, open, onOpenChange }: DecisionDialogProps) {
  const queryClient = useQueryClient();
  const [conflict, setConflict] = useState(false);
  const approve = kind === 'approve';

  const form = useForm<DecisionValues>({
    resolver: zodResolver(decisionSchema),
    defaultValues: { note: '', confirmedFraud: false },
  });

  useEffect(() => {
    if (open) {
      form.reset({ note: '', confirmedFraud: false });
      setConflict(false);
    }
  }, [open, form]);

  const mutation = useMutation({
    mutationFn: (values: DecisionValues) =>
      approve ? approveCase(caseItem.id, values.note) : declineCase(caseItem.id, values.note, values.confirmedFraud),
    meta: { silent: true },
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.cases.detail(caseItem.id), updated);
      void queryClient.invalidateQueries({ queryKey: queryKeys.cases.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.payments.detail(caseItem.paymentId) });
      toast.success(approve ? 'Payment approved' : 'Payment declined', {
        description: approve
          ? 'The saga resumes and settles the payment. The decision is in the audit trail.'
          : 'Reserved funds are released back to the customer. The decision is in the audit trail.',
      });
      onOpenChange(false);
    },
    onError: (error) => {
      if (isApiError(error) && error.status === 409) {
        setConflict(true);
        void queryClient.invalidateQueries({ queryKey: queryKeys.cases.detail(caseItem.id) });
        void queryClient.invalidateQueries({ queryKey: queryKeys.cases.audit(caseItem.id) });
      }
    },
  });

  const error = mutation.error;
  const amount = formatMoney(caseItem.amountMinor, caseItem.currency);

  return (
    <Dialog open={open} onOpenChange={(next) => !mutation.isPending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {approve ? (
              <CircleCheck className="size-5 text-emerald-600" aria-hidden="true" />
            ) : (
              <ShieldX className="size-5 text-rose-600" aria-hidden="true" />
            )}
            {approve ? 'Approve payment' : 'Decline payment'}
          </DialogTitle>
          <DialogDescription>
            {approve
              ? `Release ${amount} from @${caseItem.customerId} for settlement (case ${shortId(caseItem.id)}).`
              : `Block ${amount} from @${caseItem.customerId} and release the reserved funds (case ${shortId(caseItem.id)}).`}
          </DialogDescription>
        </DialogHeader>

        {conflict ? (
          <Alert variant="warning">
            <Users aria-hidden="true" />
            <AlertTitle>Another analyst already decided this case</AlertTitle>
            <AlertDescription>The case has been refreshed with their decision. No further action is needed.</AlertDescription>
          </Alert>
        ) : null}
        {error && !conflict ? (
          <Alert variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertTitle>{isApiError(error) ? error.title : 'Decision failed'}</AlertTitle>
            <AlertDescription>
              <p>{isApiError(error) ? (error.detail ?? 'Please try again.') : error.message}</p>
              {isApiError(error) && error.correlationId ? <p className="font-mono text-xs">Ref {error.correlationId}</p> : null}
            </AlertDescription>
          </Alert>
        ) : null}

        <form id={`decision-${kind}`} onSubmit={form.handleSubmit((values) => mutation.mutate(values))} className="space-y-4" noValidate>
          <div className="space-y-2">
            <Label htmlFor={`note-${kind}`}>Decision note</Label>
            <Textarea
              id={`note-${kind}`}
              rows={4}
              placeholder={approve ? 'Why is this payment legitimate?' : 'Why is this payment being blocked?'}
              aria-invalid={!!form.formState.errors.note}
              aria-describedby={`note-${kind}-error`}
              disabled={conflict}
              {...form.register('note')}
            />
            <div className="flex flex-wrap gap-1.5">
              {NOTE_TEMPLATES[kind].map((template) => (
                <button
                  key={template}
                  type="button"
                  disabled={conflict}
                  onClick={() => form.setValue('note', template, { shouldValidate: true })}
                  className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50"
                >
                  {template}
                </button>
              ))}
            </div>
            {form.formState.errors.note ? (
              <p id={`note-${kind}-error`} role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {form.formState.errors.note.message}
              </p>
            ) : null}
          </div>

          {!approve ? (
            <Controller
              control={form.control}
              name="confirmedFraud"
              render={({ field }) => (
                <label
                  htmlFor="confirmed-fraud"
                  className={cn(
                    'flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors',
                    field.value && 'border-rose-300 bg-rose-50 dark:border-rose-400/30 dark:bg-rose-400/10',
                  )}
                >
                  <Checkbox
                    id="confirmed-fraud"
                    checked={field.value}
                    onCheckedChange={(checked) => field.onChange(checked === true)}
                    disabled={conflict}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="block text-sm font-medium">Confirmed fraud</span>
                    <span className="block text-xs text-muted-foreground">
                      Labels this payment as fraud for model retraining and feeds the customer&apos;s risk profile.
                    </span>
                  </span>
                </label>
              )}
            />
          ) : null}
        </form>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>
            {conflict ? 'Close' : 'Cancel'}
          </Button>
          {conflict ? null : (
            <Button
              type="submit"
              form={`decision-${kind}`}
              variant={approve ? 'success' : 'destructive'}
              loading={mutation.isPending}
            >
              {approve ? 'Approve payment' : 'Decline payment'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
