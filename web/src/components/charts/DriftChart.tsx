import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { FeatureDrift } from '@/api/types';
import { AXIS_TICK, CHART_COLORS, ChartTooltipContent } from './ChartTooltip';

const STATUS_FILL: Record<string, string> = {
  OK: CHART_COLORS.approve,
  WARN: CHART_COLORS.review,
  ALERT: CHART_COLORS.decline,
};

/** Population Stability Index per feature (PSI < 0.1 OK, < 0.25 WARN, otherwise ALERT). */
export function DriftChart({ features }: { features: FeatureDrift[] }) {
  const data = [...features]
    .sort((a, b) => b.psi - a.psi)
    .map((f) => ({ feature: f.feature, psi: Number(f.psi.toFixed(4)), status: f.status, fill: STATUS_FILL[f.status] ?? CHART_COLORS.neutral }));
  const maxPsi = Math.max(0.3, ...data.map((d) => d.psi));
  const height = Math.max(220, data.length * 26 + 40);

  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} layout="vertical" margin={{ top: 16, right: 24, bottom: 4, left: 8 }} barCategoryGap={4}>
        <CartesianGrid horizontal={false} stroke="var(--border)" strokeDasharray="3 3" />
        <XAxis type="number" domain={[0, Math.ceil(maxPsi * 20) / 20]} tick={AXIS_TICK} tickLine={false} axisLine={false} />
        <YAxis
          type="category"
          dataKey="feature"
          width={150}
          tick={{ ...AXIS_TICK, fontFamily: 'var(--font-mono)' }}
          tickLine={false}
          axisLine={false}
          interval={0}
        />
        <ReferenceLine
          x={0.1}
          stroke={CHART_COLORS.review}
          strokeDasharray="4 4"
          label={{ value: 'WARN 0.10', position: 'top', fill: 'var(--muted-foreground)', fontSize: 10 }}
        />
        <ReferenceLine
          x={0.25}
          stroke={CHART_COLORS.decline}
          strokeDasharray="4 4"
          label={{ value: 'ALERT 0.25', position: 'top', fill: 'var(--muted-foreground)', fontSize: 10 }}
        />
        <Tooltip
          cursor={{ fill: 'var(--muted)', opacity: 0.5 }}
          content={<ChartTooltipContent valueFormatter={(v, entry) => `${v.toFixed(3)} (${String((entry.payload as { status?: string } | undefined)?.status ?? '')})`} />}
        />
        <Bar dataKey="psi" name="PSI" radius={[0, 4, 4, 0]} isAnimationActive={false} maxBarSize={18} />
      </BarChart>
    </ResponsiveContainer>
  );
}
