import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatNumber } from '@/lib/format';
import { DEFAULT_THRESHOLDS } from '@/lib/labels';
import { AXIS_TICK, CHART_COLORS, ChartTooltipContent } from './ChartTooltip';

interface RiskHistogramProps {
  scores: number[];
  thresholds?: { review: number; decline: number };
  bins?: number;
  height?: number;
}

/** Distribution of risk scores in fixed-width bins, coloured by the decision band of each bin. */
export function RiskHistogram({ scores, thresholds = DEFAULT_THRESHOLDS, bins = 10, height = 200 }: RiskHistogramProps) {
  const width = 1 / bins;
  const data = Array.from({ length: bins }, (_, i) => {
    const from = i * width;
    const mid = from + width / 2;
    const fill = mid >= thresholds.decline ? CHART_COLORS.decline : mid >= thresholds.review ? CHART_COLORS.review : CHART_COLORS.approve;
    return { bin: `${from.toFixed(1)}`, label: `${from.toFixed(1)}–${(from + width).toFixed(1)}`, count: 0, fill };
  });
  for (const score of scores) {
    if (!Number.isFinite(score)) continue;
    const index = Math.min(bins - 1, Math.max(0, Math.floor(score / width)));
    data[index].count += 1;
  }

  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }} barCategoryGap={3}>
        <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
        <XAxis dataKey="bin" tick={AXIS_TICK} tickLine={false} axisLine={false} interval={0} />
        <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={44} allowDecimals={false} />
        <Tooltip
          cursor={{ fill: 'var(--muted)', opacity: 0.5 }}
          content={
            <ChartTooltipContent
              labelFormatter={(_label, payload) => {
                const row = payload[0]?.payload as { label?: string } | undefined;
                return `Score ${row?.label ?? ''}`;
              }}
              valueFormatter={(v) => `${formatNumber(v)} payments`}
            />
          }
        />
        <Bar dataKey="count" name="Payments" radius={[4, 4, 0, 0]} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}
