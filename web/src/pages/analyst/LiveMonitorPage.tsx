import { useMemo } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Activity, Banknote, CircleCheck, Gauge, Hourglass, Inbox, ShieldX, TimerOff } from 'lucide-react';
import { getPaymentStats } from '@/api/payments';
import { queryKeys } from '@/api/queryKeys';
import type { CasePriority } from '@/api/types';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { DecisionDonut } from '@/components/charts/DecisionDonut';
import { CHART_COLORS } from '@/components/charts/ChartTooltip';
import { RiskHistogram } from '@/components/charts/RiskHistogram';
import { TpsChart } from '@/components/charts/TpsChart';
import { KpiCard } from '@/components/shared/KpiCard';
import { PageHeader } from '@/components/shared/PageHeader';
import { PriorityBadge } from '@/components/shared/badges';
import { ErrorState } from '@/components/shared/states';
import { LiveFeed } from '@/features/analyst/LiveFeed';
import { computeTpsSeries, latestRiskScores } from '@/features/analyst/liveMetrics';
import { useCaseStats, useThresholds } from '@/hooks/queries';
import { useNow } from '@/hooks/useNow';
import { formatNumber, formatPercent, formatScore } from '@/lib/format';
import { CASE_PRIORITIES } from '@/lib/labels';
import { formatMoney } from '@/lib/money';
import { useLiveFeed } from '@/realtime/liveFeedStore';

const PRIORITY_BAR: Record<CasePriority, string> = {
  CRITICAL: 'bg-rose-500',
  HIGH: 'bg-amber-500',
  MEDIUM: 'bg-sky-500',
  LOW: 'bg-slate-400',
};

export default function LiveMonitorPage() {
  const stats = useQuery({
    queryKey: queryKeys.payments.stats(60),
    queryFn: ({ signal }) => getPaymentStats(60, signal),
    refetchInterval: 10_000,
  });
  const caseStats = useCaseStats(10_000);
  const thresholds = useThresholds();
  const feed = useLiveFeed();
  const now = useNow(1_000);

  const tpsSeries = computeTpsSeries(feed.events, now);
  const riskScores = useMemo(() => latestRiskScores(feed.events), [feed.events]);
  const s = stats.data;
  const cs = caseStats.data;

  const volume = s
    ? Object.entries(s.volumeByCurrency ?? {})
        .map(([currency, v]) => formatMoney(v.amountMinor, currency, { compact: true }))
        .join(' · ')
    : '';

  const donut = s
    ? [
        { name: 'Completed', value: s.completed, fill: CHART_COLORS.approve },
        { name: 'In review', value: s.inReview, fill: CHART_COLORS.review },
        { name: 'Declined', value: s.declined, fill: CHART_COLORS.decline },
        { name: 'Failed', value: s.failed, fill: CHART_COLORS.neutral },
        { name: 'In flight', value: s.pending, fill: CHART_COLORS.info },
      ]
    : [];

  const openCases = (cs?.open ?? 0) + (cs?.inProgress ?? 0);
  const avgResolution = cs?.avgResolutionMinutes;
  const priorityTotal = CASE_PRIORITIES.reduce((sum, p) => sum + (cs?.byPriority?.[p] ?? 0), 0);

  return (
    <>
      <PageHeader
        title="Live monitor"
        description="Real-time payment flow, fraud decisions and analyst workload. KPIs cover the last 60 minutes."
        actions={
          <Button asChild variant="outline">
            <Link to="/analyst/cases">
              <Inbox aria-hidden="true" /> Case queue
            </Link>
          </Button>
        }
      />

      {stats.error && !s ? (
        <Card className="mb-6">
          <ErrorState error={stats.error} title="Payment KPIs are unavailable" onRetry={() => void stats.refetch()} compact />
        </Card>
      ) : null}

      <section aria-label="Key indicators" className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Throughput (last minute)"
          icon={Activity}
          loading={stats.isLoading}
          value={s ? `${s.tpsLastMinute.toFixed(2)} tps` : '—'}
          hint={s ? `${formatNumber(s.total)} payments in ${s.windowMinutes} min` : undefined}
        />
        <KpiCard
          label="Approval rate"
          icon={CircleCheck}
          tone="success"
          loading={stats.isLoading}
          value={s ? formatPercent(s.approvalRate) : '—'}
          hint={s ? `${formatNumber(s.completed)} completed` : undefined}
        />
        <KpiCard
          label="Review rate"
          icon={Hourglass}
          tone="warning"
          loading={stats.isLoading}
          value={s ? formatPercent(s.reviewRate) : '—'}
          hint={s ? `${formatNumber(s.inReview)} awaiting an analyst` : undefined}
        />
        <KpiCard
          label="Decline rate"
          icon={ShieldX}
          tone="danger"
          loading={stats.isLoading}
          value={s ? formatPercent(s.declineRate) : '—'}
          hint={s ? `${formatNumber(s.declined)} declined · ${formatNumber(s.failed)} failed` : undefined}
        />
        <KpiCard
          label="Average risk score"
          icon={Gauge}
          tone="info"
          loading={stats.isLoading}
          value={s ? formatScore(s.avgRiskScore, 3) : '—'}
          hint={`Review ≥ ${thresholds.review.toFixed(2)} · decline ≥ ${thresholds.decline.toFixed(2)}`}
        />
        <KpiCard
          label="Open cases"
          icon={Inbox}
          tone="warning"
          loading={caseStats.isLoading}
          value={cs ? formatNumber(openCases) : '—'}
          hint={cs ? `${formatNumber(cs.inProgress)} in progress · ${formatNumber(cs.resolvedToday)} resolved today` : undefined}
        />
        <KpiCard
          label="SLA breaches"
          icon={TimerOff}
          tone="danger"
          alert={(cs?.slaBreached ?? 0) > 0}
          loading={caseStats.isLoading}
          value={cs ? formatNumber(cs.slaBreached) : '—'}
          hint={typeof avgResolution === 'number' ? `Avg resolution ${avgResolution.toFixed(1)} min` : 'Average resolution time pending'}
        />
        <KpiCard
          label="Volume (60 min)"
          icon={Banknote}
          tone="primary"
          loading={stats.isLoading}
          value={<span className="text-xl">{volume || '—'}</span>}
          hint="Settled and in-flight value by currency"
        />
      </section>

      <div className="mb-6 grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>Throughput, last 5 minutes</CardTitle>
              <CardDescription>New and flagged payments per second, computed from live events (10 s buckets)</CardDescription>
            </div>
            <CardAction>
              <span className="flex items-center gap-3 text-xs text-muted-foreground">
                <Legend color={CHART_COLORS.primary} label="Payments" />
                <Legend color={CHART_COLORS.decline} label="Flagged" />
              </span>
            </CardAction>
          </CardHeader>
          <CardContent>
            <TpsChart data={tpsSeries} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Outcomes</CardTitle>
              <CardDescription>Payment states, last 60 minutes</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <DecisionDonut data={donut} centerLabel="payments" centerValue={s ? formatNumber(s.total) : '—'} />
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <LiveFeed thresholds={thresholds} />
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Risk score distribution</CardTitle>
                <CardDescription>
                  Latest score of {formatNumber(riskScores.length)} live payment{riskScores.length === 1 ? '' : 's'}
                </CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <RiskHistogram scores={riskScores} thresholds={thresholds} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Open cases by priority</CardTitle>
                <CardDescription>SLA: critical 15 min · high 1 h · medium 4 h · low 24 h</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <ul className="space-y-3">
                {CASE_PRIORITIES.map((priority) => {
                  const count = cs?.byPriority?.[priority] ?? 0;
                  const pct = priorityTotal > 0 ? (count / priorityTotal) * 100 : 0;
                  return (
                    <li key={priority} className="space-y-1.5">
                      <div className="flex items-center justify-between text-sm">
                        <PriorityBadge priority={priority} />
                        <span className="font-medium tabular-nums">{formatNumber(count)}</span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                        <div className={`h-full rounded-full ${PRIORITY_BAR[priority]} transition-all duration-500`} style={{ width: `${pct}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="size-2 rounded-sm" style={{ backgroundColor: color }} aria-hidden="true" />
      {label}
    </span>
  );
}
