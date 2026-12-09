import { Check, CircleAlert, Hourglass, LoaderCircle, X } from 'lucide-react';
import type { PaymentResponse, PaymentStatus, PaymentTimelineEntry } from '@/api/types';
import { formatDuration, formatTimeMs, toEpochMs } from '@/lib/format';
import { describeFailure, isTerminalStatus, paymentStatusMeta } from '@/lib/labels';
import { cn } from '@/lib/utils';

type StepState = 'done' | 'current' | 'warning' | 'failed' | 'upcoming';

interface Step {
  key: string;
  label: string;
  state: StepState;
  at?: string;
  deltaMs?: number | null;
  detail?: string | null;
}

const UPCOMING_LABELS: Partial<Record<PaymentStatus, string>> = {
  FUNDS_RESERVED: 'Reserve funds',
  IN_REVIEW: 'Analyst review',
  APPROVED: 'Fraud decision',
  COMPLETED: 'Settle with payee',
};

const HAPPY_PATH: PaymentStatus[] = ['PENDING', 'FUNDS_RESERVED', 'APPROVED', 'COMPLETED'];
const REVIEW_PATH: PaymentStatus[] = ['PENDING', 'FUNDS_RESERVED', 'IN_REVIEW', 'APPROVED', 'COMPLETED'];

function entriesFor(payment: PaymentResponse): PaymentTimelineEntry[] {
  const entries = [...(payment.timeline ?? [])].sort(
    (a, b) => (toEpochMs(a.at) ?? 0) - (toEpochMs(b.at) ?? 0),
  );
  if (entries.length > 0) return entries;
  // Older payloads without a timeline: synthesise the start and the current state.
  const synthetic: PaymentTimelineEntry[] = [{ status: 'PENDING', reason: null, at: payment.createdAt }];
  if (payment.status !== 'PENDING') {
    synthetic.push({ status: payment.status, reason: payment.failureReason, at: payment.updatedAt });
  }
  return synthetic;
}

export function buildSteps(payment: PaymentResponse): Step[] {
  const entries = entriesFor(payment);
  const terminal = isTerminalStatus(payment.status);
  const steps: Step[] = entries.map((entry, index) => {
    const isLast = index === entries.length - 1;
    const prevAt = index > 0 ? toEpochMs(entries[index - 1].at) : null;
    const at = toEpochMs(entry.at);
    let state: StepState = 'done';
    if (entry.status === 'DECLINED' || entry.status === 'FAILED') state = 'failed';
    else if (entry.status === 'IN_REVIEW') state = isLast ? 'warning' : 'done';
    else if (isLast && !terminal) state = 'current';
    const failure = entry.status === 'DECLINED' || entry.status === 'FAILED' ? describeFailure(entry.reason ?? payment.failureReason) : null;
    return {
      key: `${entry.status}-${index}`,
      label: paymentStatusMeta(entry.status).label,
      state,
      at: entry.at,
      deltaMs: prevAt !== null && at !== null ? at - prevAt : null,
      detail: failure ?? (entry.reason ? entry.reason.replace(/_/g, ' ').toLowerCase() : null),
    };
  });

  if (!terminal) {
    const seen = new Set(entries.map((e) => e.status));
    const path = seen.has('IN_REVIEW') || payment.status === 'IN_REVIEW' ? REVIEW_PATH : HAPPY_PATH;
    const index = path.indexOf(payment.status);
    const upcoming = index === -1 ? [] : path.slice(index + 1);
    for (const status of upcoming) {
      steps.push({
        key: `upcoming-${status}`,
        label:
          status === 'APPROVED' && path === REVIEW_PATH ? 'Analyst decision' : (UPCOMING_LABELS[status] ?? paymentStatusMeta(status).label),
        state: 'upcoming',
      });
    }
  }
  return steps;
}

const CIRCLE: Record<StepState, string> = {
  done: 'bg-emerald-500 text-white ring-emerald-500/20',
  current: 'bg-sky-500 text-white ring-sky-500/25',
  warning: 'bg-amber-500 text-white ring-amber-500/25',
  failed: 'bg-rose-500 text-white ring-rose-500/25',
  upcoming: 'bg-card text-muted-foreground ring-border border border-dashed border-muted-foreground/40',
};

function StepIcon({ state }: { state: StepState }) {
  switch (state) {
    case 'done':
      return <Check className="size-3.5" aria-hidden="true" />;
    case 'current':
      return <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />;
    case 'warning':
      return <Hourglass className="size-3.5" aria-hidden="true" />;
    case 'failed':
      return <X className="size-3.5" aria-hidden="true" />;
    default:
      return <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />;
  }
}

/** Vertical saga timeline with sub-second timestamps and step-to-step latency. */
export function PaymentTimeline({ payment, className }: { payment: PaymentResponse; className?: string }) {
  const steps = buildSteps(payment);
  const first = toEpochMs(payment.timeline?.[0]?.at ?? payment.createdAt);
  const last = toEpochMs(payment.updatedAt);
  const total = isTerminalStatus(payment.status) && first !== null && last !== null ? last - first : null;

  return (
    <div className={className}>
      <ol className="relative space-y-0" aria-label="Payment progress">
        {steps.map((step, index) => (
          <li
            key={step.key}
            className="relative flex gap-3 pb-5 last:pb-0"
            aria-current={step.state === 'current' || step.state === 'warning' ? 'step' : undefined}
          >
            {index < steps.length - 1 ? (
              <span
                className={cn(
                  'absolute top-7 left-[13px] h-[calc(100%-1.5rem)] w-px',
                  step.state === 'upcoming' || steps[index + 1]?.state === 'upcoming'
                    ? 'border-l border-dashed border-muted-foreground/30'
                    : 'bg-emerald-500/40',
                )}
                aria-hidden="true"
              />
            ) : null}
            <span
              className={cn(
                'relative z-10 mt-0.5 flex size-[27px] shrink-0 items-center justify-center rounded-full ring-4',
                CIRCLE[step.state],
              )}
            >
              <StepIcon state={step.state} />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <p className={cn('text-sm font-medium', step.state === 'upcoming' && 'text-muted-foreground')}>
                  {step.label}
                  {step.state === 'failed' ? <CircleAlert className="ml-1 inline size-3.5 text-rose-500" aria-hidden="true" /> : null}
                </p>
                {step.at ? (
                  <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {formatTimeMs(step.at)}
                    {step.deltaMs !== null && step.deltaMs !== undefined ? (
                      <span className="ml-2 text-foreground/60">+{formatDuration(step.deltaMs)}</span>
                    ) : null}
                  </p>
                ) : (
                  <p className="text-[11px] text-muted-foreground">Pending</p>
                )}
              </div>
              {step.detail ? <p className="mt-0.5 text-xs text-muted-foreground first-letter:uppercase">{step.detail}</p> : null}
            </div>
          </li>
        ))}
      </ol>
      {total !== null ? (
        <p className="mt-4 rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
          End to end in <span className="font-semibold text-foreground tabular-nums">{formatDuration(total)}</span>
        </p>
      ) : null}
    </div>
  );
}
