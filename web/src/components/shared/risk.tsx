import type { DecisionReason } from '@/api/types';
import { formatScore, humanize } from '@/lib/format';
import { DEFAULT_THRESHOLDS, RISK_BAND_META, riskBand, ruleLabel } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';

const BAND_STROKE = {
  low: 'stroke-emerald-500',
  elevated: 'stroke-amber-500',
  high: 'stroke-rose-500',
} as const;

const BAND_TEXT = {
  low: 'text-emerald-600 dark:text-emerald-400',
  elevated: 'text-amber-600 dark:text-amber-400',
  high: 'text-rose-600 dark:text-rose-400',
} as const;

interface RiskGaugeProps {
  score: number | null | undefined;
  thresholds?: { review: number; decline: number };
  size?: number;
  className?: string;
}

/**
 * Semicircular risk gauge with the review/decline zones drawn on the track and a needle at the
 * score. Pure SVG, so it stays crisp and costs no extra dependency.
 */
export function RiskGauge({ score, thresholds = DEFAULT_THRESHOLDS, size = 220, className }: RiskGaugeProps) {
  const width = size;
  const height = size * 0.62;
  const cx = width / 2;
  const cy = size * 0.52;
  const r = size * 0.4;
  const stroke = size * 0.07;

  const point = (value: number, radius = r) => {
    const angle = Math.PI * (1 - Math.max(0, Math.min(1, value)));
    return { x: cx + radius * Math.cos(angle), y: cy - radius * Math.sin(angle) };
  };
  const arc = (from: number, to: number) => {
    const a = point(from);
    const b = point(to);
    return `M ${a.x.toFixed(2)} ${a.y.toFixed(2)} A ${r} ${r} 0 0 1 ${b.x.toFixed(2)} ${b.y.toFixed(2)}`;
  };

  const has = score !== null && score !== undefined && Number.isFinite(score);
  const value = has ? Math.max(0, Math.min(1, score as number)) : 0;
  const band = riskBand(value, thresholds);
  const needleTip = point(value, r - stroke * 0.9);

  return (
    <figure className={cn('flex flex-col items-center', className)}>
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={has ? `Risk score ${formatScore(value)} out of 1, ${RISK_BAND_META[band].label.toLowerCase()} risk` : 'Not scored'}
      >
        <path d={arc(0, thresholds.review)} className="stroke-emerald-500/25" strokeWidth={stroke} fill="none" />
        <path d={arc(thresholds.review, thresholds.decline)} className="stroke-amber-500/25" strokeWidth={stroke} fill="none" />
        <path d={arc(thresholds.decline, 1)} className="stroke-rose-500/25" strokeWidth={stroke} fill="none" />
        {has && value > 0.002 ? (
          <path d={arc(0, value)} className={BAND_STROKE[band]} strokeWidth={stroke} strokeLinecap="round" fill="none" />
        ) : null}
        {[thresholds.review, thresholds.decline].map((t) => {
          const outer = point(t, r + stroke * 0.75);
          const inner = point(t, r - stroke * 0.75);
          return (
            <line
              key={t}
              x1={inner.x}
              y1={inner.y}
              x2={outer.x}
              y2={outer.y}
              className="stroke-foreground/40"
              strokeWidth={1.5}
            />
          );
        })}
        {has ? (
          <>
            <line x1={cx} y1={cy} x2={needleTip.x} y2={needleTip.y} className="stroke-foreground" strokeWidth={2.5} strokeLinecap="round" />
            <circle cx={cx} cy={cy} r={stroke * 0.45} className="fill-foreground" />
          </>
        ) : null}
        <text x={point(0, r).x} y={cy + stroke * 1.4} textAnchor="middle" className="fill-muted-foreground text-[10px]">
          0
        </text>
        <text x={point(1, r).x} y={cy + stroke * 1.4} textAnchor="middle" className="fill-muted-foreground text-[10px]">
          1
        </text>
      </svg>
      <figcaption className="-mt-1 text-center">
        <div className={cn('text-3xl font-semibold tracking-tight tabular-nums', has ? BAND_TEXT[band] : 'text-muted-foreground')}>
          {has ? formatScore(value) : '—'}
        </div>
        <div className="text-xs text-muted-foreground">
          {has ? `${RISK_BAND_META[band].label} risk` : 'Not scored'} · review ≥ {thresholds.review.toFixed(2)} · decline ≥{' '}
          {thresholds.decline.toFixed(2)}
        </div>
      </figcaption>
    </figure>
  );
}

/**
 * SHAP contribution bars: how much each signal pushed the score up (rose) or down (emerald).
 * Diverging around zero so negative contributions read correctly too.
 */
export function ReasonBars({ reasons, className }: { reasons: DecisionReason[] | null | undefined; className?: string }) {
  const list = [...(reasons ?? [])]
    .filter((r) => r && typeof r.contribution === 'number' && Number.isFinite(r.contribution))
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
  if (list.length === 0) {
    return <p className={cn('text-sm text-muted-foreground', className)}>No model explanations were recorded for this decision.</p>;
  }
  const max = Math.max(...list.map((r) => Math.abs(r.contribution)), 0.0001);
  const anyNegative = list.some((r) => r.contribution < 0);

  return (
    <ul className={cn('space-y-3', className)} aria-label="Model explanation (SHAP contributions)">
      {list.map((reason, index) => {
        const pct = (Math.abs(reason.contribution) / max) * (anyNegative ? 50 : 100);
        const positive = reason.contribution >= 0;
        return (
          // Codes can be rule ids, feature names or "hour_of_day" and are not guaranteed unique.
          <li key={`${reason.code}-${index}`} className="space-y-1">
            <div className="flex items-start justify-between gap-3 text-sm">
              <div className="min-w-0">
                <p className="font-medium leading-snug">{reason.description || humanize(reason.code)}</p>
                <code className="text-[11px] text-muted-foreground">{reason.code}</code>
              </div>
              <span
                className={cn(
                  'shrink-0 font-mono text-xs tabular-nums',
                  positive ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400',
                )}
              >
                {positive ? '+' : '−'}
                {Math.abs(reason.contribution).toFixed(3)}
              </span>
            </div>
            <div className="relative h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              {anyNegative ? <span className="absolute inset-y-0 left-1/2 w-px bg-foreground/20" /> : null}
              <span
                className={cn(
                  'absolute inset-y-0 rounded-full transition-all duration-500',
                  positive ? 'bg-linear-to-r from-rose-400 to-rose-600' : 'bg-linear-to-l from-emerald-400 to-emerald-600',
                )}
                style={
                  anyNegative
                    ? positive
                      ? { left: '50%', width: `${pct}%` }
                      : { right: '50%', width: `${pct}%` }
                    : { left: 0, width: `${pct}%` }
                }
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function RulesList({ rules, className }: { rules: string[] | null | undefined; className?: string }) {
  if (!rules || rules.length === 0) {
    return <p className={cn('text-sm text-muted-foreground', className)}>No rules triggered.</p>;
  }
  return (
    <div className={cn('flex flex-wrap gap-1.5', className)}>
      {rules.map((rule) => (
        <Badge key={rule} tone="warning" className="font-mono text-[11px]" title={rule}>
          {ruleLabel(rule)}
        </Badge>
      ))}
    </div>
  );
}
