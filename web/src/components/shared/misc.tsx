import type { ReactNode } from 'react';
import { Clock, TimerOff } from 'lucide-react';
import { useNow } from '@/hooks/useNow';
import { formatCountdown, formatDateTime, formatRelative, prettyJson, toEpochMs } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CopyButton } from './CopyButton';

/** Relative time ("3 minutes ago") that refreshes itself; full timestamp on hover. */
export function TimeAgo({ value, className }: { value: string | null | undefined; className?: string }) {
  useNow(30_000);
  if (!value) return <span className="text-muted-foreground">—</span>;
  return (
    <time dateTime={value} title={formatDateTime(value)} className={cn('whitespace-nowrap', className)}>
      {formatRelative(value)}
    </time>
  );
}

interface SlaChipProps {
  dueAt: string | null | undefined;
  breached?: boolean;
  resolved?: boolean;
  /** Total SLA length in minutes; colours the chip by the share of time left. */
  slaMinutes?: number;
  className?: string;
}

/** Live SLA countdown: emerald with plenty of time, amber under 25 %, rose when breached. */
export function SlaChip({ dueAt, breached, resolved, slaMinutes, className }: SlaChipProps) {
  const now = useNow(1_000);
  const due = toEpochMs(dueAt);
  if (due === null) return <span className="text-muted-foreground">—</span>;
  if (resolved) {
    return <span className={cn('text-xs text-muted-foreground', className)}>Closed</span>;
  }
  const secondsLeft = Math.round((due - now) / 1000);
  const isBreached = breached || secondsLeft <= 0;
  const share = slaMinutes ? secondsLeft / (slaMinutes * 60) : 1;
  const tone = isBreached
    ? 'bg-rose-50 text-rose-700 ring-rose-600/20 dark:bg-rose-400/10 dark:text-rose-300'
    : share < 0.25
      ? 'bg-amber-50 text-amber-800 ring-amber-600/25 dark:bg-amber-400/10 dark:text-amber-300'
      : 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-400/10 dark:text-emerald-300';
  const Icon = isBreached ? TimerOff : Clock;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums ring-1 ring-inset',
        tone,
        className,
      )}
      title={`SLA due ${formatDateTime(dueAt)}`}
    >
      <Icon className="size-3" aria-hidden="true" />
      {isBreached ? `Breached ${formatCountdown(-secondsLeft)} ago` : `${formatCountdown(secondsLeft)} left`}
    </span>
  );
}

/** Pretty-printed JSON block with a copy button. */
export function JsonBlock({ value, className, maxHeight = 320 }: { value: string | object | null | undefined; className?: string; maxHeight?: number }) {
  const text = typeof value === 'string' ? prettyJson(value) : value ? JSON.stringify(value, null, 2) : '';
  return (
    <div className={cn('relative rounded-lg border bg-muted/50', className)}>
      <div className="absolute top-1.5 right-1.5">
        <CopyButton value={text} label="Copy JSON" />
      </div>
      <pre className="overflow-auto p-3 pr-9 font-mono text-xs leading-relaxed" style={{ maxHeight }}>
        <code>{text || '—'}</code>
      </pre>
    </div>
  );
}

/** Small "label: value" pair used in detail panels. */
export function DetailItem({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn('min-w-0 space-y-1', className)}>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="truncate text-sm">{children}</dd>
    </div>
  );
}
