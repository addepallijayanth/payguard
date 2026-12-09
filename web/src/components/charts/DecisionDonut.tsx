import { Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { formatNumber, formatPercent } from '@/lib/format';
import { ChartTooltipContent } from './ChartTooltip';

export interface DonutSlice {
  name: string;
  value: number;
  fill: string;
}

interface DecisionDonutProps {
  data: DonutSlice[];
  centerLabel: string;
  centerValue: string;
  height?: number;
}

/** Donut with a centre total and an accessible legend that doubles as the data table. */
export function DecisionDonut({ data, centerLabel, centerValue, height = 200 }: DecisionDonutProps) {
  const total = data.reduce((sum, d) => sum + d.value, 0);
  const slices = total > 0 ? data.filter((d) => d.value > 0) : [{ name: 'No data', value: 1, fill: 'var(--muted)' }];

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row">
      <div className="relative w-full max-w-[220px] shrink-0" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={slices}
              dataKey="value"
              nameKey="name"
              innerRadius="68%"
              outerRadius="96%"
              paddingAngle={total > 0 && slices.length > 1 ? 2 : 0}
              stroke="none"
              isAnimationActive={false}
            />
            {total > 0 ? (
              <Tooltip content={<ChartTooltipContent hideLabel valueFormatter={(v) => `${formatNumber(v)} · ${formatPercent(v / total)}`} />} />
            ) : null}
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-semibold tracking-tight tabular-nums">{centerValue}</span>
          <span className="text-[11px] text-muted-foreground">{centerLabel}</span>
        </div>
      </div>
      <ul className="w-full space-y-2 text-sm">
        {data.map((slice) => (
          <li key={slice.name} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <span className="size-2.5 rounded-sm" style={{ backgroundColor: slice.fill }} aria-hidden="true" />
              {slice.name}
            </span>
            <span className="tabular-nums text-muted-foreground">
              <span className="font-medium text-foreground">{formatNumber(slice.value)}</span>
              <span className="ml-2 inline-block w-12 text-right">{total > 0 ? formatPercent(slice.value / total) : '—'}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
