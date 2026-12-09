import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/misc';
import type { Tone } from '@/lib/labels';
import { cn } from '@/lib/utils';

const ICON_TONE: Record<Tone, string> = {
  primary: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-400/10 dark:text-indigo-300',
  success: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-400/10 dark:text-emerald-300',
  warning: 'bg-amber-50 text-amber-600 dark:bg-amber-400/10 dark:text-amber-300',
  danger: 'bg-rose-50 text-rose-600 dark:bg-rose-400/10 dark:text-rose-300',
  info: 'bg-sky-50 text-sky-600 dark:bg-sky-400/10 dark:text-sky-300',
  neutral: 'bg-slate-100 text-slate-600 dark:bg-slate-400/10 dark:text-slate-300',
};

interface KpiCardProps {
  label: string;
  value: ReactNode;
  icon?: LucideIcon;
  tone?: Tone;
  hint?: ReactNode;
  loading?: boolean;
  /** Highlight the tile (e.g. SLA breaches above zero). */
  alert?: boolean;
  className?: string;
}

/** KPI tile. The value is an aria-live region so screen readers hear live updates. */
export function KpiCard({ label, value, icon: Icon, tone = 'primary', hint, loading, alert, className }: KpiCardProps) {
  return (
    <Card
      className={cn(
        'gap-3 p-4 transition-shadow hover:shadow-sm',
        alert && 'border-rose-300 ring-1 ring-rose-200 dark:border-rose-400/40 dark:ring-rose-400/20',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        {Icon ? (
          <span className={cn('flex size-8 items-center justify-center rounded-lg', ICON_TONE[tone])}>
            <Icon className="size-4" aria-hidden="true" />
          </span>
        ) : null}
      </div>
      {loading ? (
        <Skeleton className="h-7 w-24" />
      ) : (
        <div className="text-2xl font-semibold tracking-tight tabular-nums" aria-live="polite" aria-atomic="true">
          {value}
        </div>
      )}
      {hint ? <div className="text-xs text-muted-foreground">{hint}</div> : null}
    </Card>
  );
}
