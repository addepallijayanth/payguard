import { useId } from 'react';
import { format } from 'date-fns';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AXIS_TICK, CHART_COLORS, ChartTooltipContent, svgSafeId } from './ChartTooltip';

export interface TpsPoint {
  /** Bucket start (epoch ms). */
  t: number;
  /** New payments per second in the bucket. */
  tps: number;
  /** Payments sent to review or declined per second in the bucket. */
  flagged: number;
}

/** Throughput over the last few minutes, computed client-side from live STOMP events. */
export function TpsChart({ data, height = 220 }: { data: TpsPoint[]; height?: number }) {
  const id = svgSafeId(useId());
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
        <defs>
          <linearGradient id={`${id}-tps`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={CHART_COLORS.primary} stopOpacity={0.35} />
            <stop offset="100%" stopColor={CHART_COLORS.primary} stopOpacity={0} />
          </linearGradient>
          <linearGradient id={`${id}-flag`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={CHART_COLORS.decline} stopOpacity={0.3} />
            <stop offset="100%" stopColor={CHART_COLORS.decline} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
        <XAxis
          dataKey="t"
          type="number"
          scale="time"
          domain={['dataMin', 'dataMax']}
          tickFormatter={(value) => format(Number(value), 'HH:mm')}
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={false}
          minTickGap={48}
        />
        <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={44} allowDecimals />
        <Tooltip
          cursor={{ stroke: 'var(--muted-foreground)', strokeOpacity: 0.3 }}
          content={
            <ChartTooltipContent
              labelFormatter={(label) => format(Number(label), 'HH:mm:ss')}
              valueFormatter={(value) => `${value.toFixed(2)} /s`}
            />
          }
        />
        <Area
          type="monotone"
          dataKey="tps"
          name="Payments"
          stroke={CHART_COLORS.primary}
          strokeWidth={2}
          fill={`url(#${id}-tps)`}
          dot={false}
          isAnimationActive={false}
        />
        <Area
          type="monotone"
          dataKey="flagged"
          name="Flagged"
          stroke={CHART_COLORS.decline}
          strokeWidth={1.5}
          fill={`url(#${id}-flag)`}
          dot={false}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
