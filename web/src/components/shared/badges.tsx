import { Badge } from '@/components/ui/badge';
import type { CaseResolution, CaseStatus } from '@/api/types';
import { formatScore } from '@/lib/format';
import {
  CASE_STATUS_META,
  decisionMeta,
  paymentStatusMeta,
  priorityMeta,
  RISK_BAND_META,
  riskBand,
  type Tone,
} from '@/lib/labels';
import { cn } from '@/lib/utils';

const DOT_CLASS: Record<Tone, string> = {
  success: 'bg-emerald-500',
  warning: 'bg-amber-500',
  danger: 'bg-rose-500',
  info: 'bg-sky-500',
  neutral: 'bg-slate-400',
  primary: 'bg-indigo-500',
};

export function ToneDot({ tone, live = false, className }: { tone: Tone; live?: boolean; className?: string }) {
  return (
    <span className={cn('relative inline-flex size-1.5 shrink-0', className)} aria-hidden="true">
      {live ? <span className={cn('absolute inline-flex size-full rounded-full opacity-75 animate-live-ping', DOT_CLASS[tone])} /> : null}
      <span className={cn('relative inline-flex size-1.5 rounded-full', DOT_CLASS[tone])} />
    </span>
  );
}

/** Payment saga status, e.g. "Completed" (emerald) or "In review" (amber, pulsing). */
export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const meta = paymentStatusMeta(status);
  return (
    <Badge tone={meta.tone} className={className} data-status={status} title={meta.description}>
      <ToneDot tone={meta.tone} live={meta.live} />
      {meta.label}
    </Badge>
  );
}

/** Fraud engine decision: APPROVE / REVIEW / DECLINE. */
export function DecisionBadge({ decision, className }: { decision: string | null | undefined; className?: string }) {
  if (!decision) {
    return (
      <Badge tone="neutral" className={className}>
        Pending
      </Badge>
    );
  }
  const meta = decisionMeta(decision);
  return (
    <Badge tone={meta.tone} className={className} data-decision={decision}>
      {meta.label}
    </Badge>
  );
}

interface RiskBadgeProps {
  score: number | null | undefined;
  thresholds?: { review: number; decline: number };
  /** Hide the band label and show only the score. */
  compact?: boolean;
  className?: string;
}

/**
 * Risk score chip coloured by the decision thresholds: emerald below review (0.30),
 * amber up to decline (0.80), rose at or above decline.
 */
export function RiskBadge({ score, thresholds, compact = false, className }: RiskBadgeProps) {
  if (score === null || score === undefined || !Number.isFinite(score)) {
    return (
      <Badge tone="neutral" className={cn('tabular-nums', className)} data-band="unknown">
        Not scored
      </Badge>
    );
  }
  const band = riskBand(score, thresholds);
  const meta = RISK_BAND_META[band];
  return (
    <Badge
      tone={meta.tone}
      className={cn('tabular-nums', className)}
      data-band={band}
      aria-label={`Risk score ${formatScore(score)}, ${meta.label.toLowerCase()}`}
    >
      <RiskMeter score={score} tone={meta.tone} />
      {formatScore(score)}
      {compact ? null : <span className="font-normal opacity-80">{meta.label}</span>}
    </Badge>
  );
}

function RiskMeter({ score, tone }: { score: number; tone: Tone }) {
  const pct = Math.max(4, Math.min(100, Math.round(score * 100)));
  return (
    <span className="relative inline-block h-1.5 w-6 overflow-hidden rounded-full bg-current/15" aria-hidden="true">
      <span className={cn('absolute inset-y-0 left-0 rounded-full', DOT_CLASS[tone])} style={{ width: `${pct}%` }} />
    </span>
  );
}

export function PriorityBadge({ priority, className }: { priority: string; className?: string }) {
  const meta = priorityMeta(priority);
  const critical = priority === 'CRITICAL';
  return (
    <Badge tone={critical ? 'solidDanger' : meta.tone} className={cn('uppercase tracking-wide text-[10px]', className)} data-priority={priority}>
      {meta.label}
    </Badge>
  );
}

export function CaseStatusBadge({
  status,
  resolution,
  className,
}: {
  status: CaseStatus;
  resolution?: CaseResolution | null;
  className?: string;
}) {
  if (status === 'RESOLVED' && resolution) {
    const approved = resolution === 'APPROVED';
    return (
      <Badge tone={approved ? 'success' : 'danger'} className={className} data-status={status} data-resolution={resolution}>
        {approved ? 'Approved' : 'Declined'}
      </Badge>
    );
  }
  const meta = CASE_STATUS_META[status] ?? { label: status, tone: 'neutral' as Tone };
  return (
    <Badge tone={meta.tone} className={className} data-status={status}>
      <ToneDot tone={meta.tone} live={status === 'OPEN'} />
      {meta.label}
    </Badge>
  );
}
