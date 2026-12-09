import type { ReactNode } from 'react';

/** Semantic chart colours, resolved from CSS variables so charts follow the light/dark theme. */
export const CHART_COLORS = {
  primary: 'var(--chart-1)',
  approve: 'var(--chart-2)',
  review: 'var(--chart-3)',
  decline: 'var(--chart-4)',
  info: 'var(--chart-5)',
  neutral: 'var(--chart-6)',
} as const;

export const AXIS_TICK = { fontSize: 11, fill: 'var(--muted-foreground)' };

interface TooltipEntry {
  name?: string | number;
  value?: unknown;
  color?: string;
  fill?: string;
  stroke?: string;
  dataKey?: unknown;
  payload?: unknown;
}

interface ChartTooltipContentProps {
  /** Injected by Recharts. */
  active?: boolean;
  /** Injected by Recharts. */
  payload?: readonly TooltipEntry[];
  /** Injected by Recharts. */
  label?: unknown;
  labelFormatter?: (label: unknown, payload: readonly TooltipEntry[]) => ReactNode;
  valueFormatter?: (value: number, entry: TooltipEntry) => ReactNode;
  hideLabel?: boolean;
}

/**
 * Theme-aware tooltip body. Pass it as an element (`content={<ChartTooltipContent />}`):
 * Recharts clones it and injects `active`, `payload` and `label`.
 */
export function ChartTooltipContent({ active, payload, label, labelFormatter, valueFormatter, hideLabel }: ChartTooltipContentProps) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="min-w-36 rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg">
      {hideLabel ? null : (
        <div className="mb-1.5 font-medium">{labelFormatter ? labelFormatter(label, payload) : String(label ?? '')}</div>
      )}
      <div className="space-y-1">
        {payload.map((entry, index) => {
          const color = entry.color ?? entry.fill ?? entry.stroke ?? 'currentColor';
          const numeric = typeof entry.value === 'number' ? entry.value : Number(entry.value);
          return (
            <div key={`${String(entry.dataKey ?? entry.name)}-${index}`} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <span className="size-2 rounded-[2px]" style={{ backgroundColor: color }} aria-hidden="true" />
                {entry.name}
              </span>
              <span className="font-mono font-medium tabular-nums">
                {valueFormatter && Number.isFinite(numeric) ? valueFormatter(numeric, entry) : String(entry.value ?? '')}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** SVG ids must not contain the characters React's useId() emits. */
export function svgSafeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '');
}
