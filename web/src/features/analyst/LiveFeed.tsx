import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Pause, Play, Radio, Trash2 } from 'lucide-react';
import type { Decision } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DecisionBadge, RiskBadge, StatusBadge } from '@/components/shared/badges';
import { EmptyState } from '@/components/shared/states';
import { useNow } from '@/hooks/useNow';
import { formatNumber, formatTime, shortId } from '@/lib/format';
import { channelLabel, mccLabel } from '@/lib/labels';
import { formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';
import { liveFeedStore, useLiveFeed, type LiveEvent } from '@/realtime/liveFeedStore';
import { useRealtime } from '@/realtime/hooks';
import { eventsPerMinute } from './liveMetrics';

type DecisionFilter = 'ALL' | Decision;

const FILTERS: { value: DecisionFilter; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'APPROVE', label: 'Approve' },
  { value: 'REVIEW', label: 'Review' },
  { value: 'DECLINE', label: 'Decline' },
];

const ROW_HEIGHT = 48;
const GRID = 'grid grid-cols-[84px_92px_minmax(90px,1fr)_minmax(110px,1fr)_70px_minmax(120px,1.2fr)_118px_132px_88px] items-center gap-3 px-4';

interface PausedSnapshot {
  events: LiveEvent[];
  total: number;
}

/** Virtualised stream of PaymentStatusChanged events from /topic/payments. */
export function LiveFeed({ thresholds }: { thresholds: { review: number; decline: number } }) {
  const feed = useLiveFeed();
  const navigate = useNavigate();
  const { status } = useRealtime();
  const now = useNow(1_000);
  const [paused, setPaused] = useState<PausedSnapshot | null>(null);
  const [filter, setFilter] = useState<DecisionFilter>('ALL');
  const parentRef = useRef<HTMLDivElement>(null);

  const source = paused?.events ?? feed.events;
  const rows = useMemo(
    () => (filter === 'ALL' ? source : source.filter((event) => event.decision === filter)),
    [source, filter],
  );
  const pendingSincePause = paused ? feed.totalReceived - paused.total : 0;
  const rate = eventsPerMinute(feed.events, now);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
    getItemKey: (index) => rows[index]?.eventId ?? index,
  });

  const togglePause = () => {
    setPaused((current) => (current ? null : { events: feed.events, total: feed.totalReceived }));
  };

  return (
    <Card className="gap-0 overflow-hidden">
      <CardHeader className="flex-wrap border-b pb-4">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Radio className={cn('size-4', status === 'connected' ? 'text-emerald-500' : 'text-muted-foreground')} aria-hidden="true" />
            Live payment feed
          </CardTitle>
          <CardDescription>
            <span className="tabular-nums">{formatNumber(feed.totalReceived)}</span> events this session ·{' '}
            <span className="tabular-nums">{formatNumber(rate)}</span>/min · /topic/payments
          </CardDescription>
        </div>
        <CardAction className="flex-wrap">
          <div className="inline-flex rounded-lg bg-muted p-0.5" role="group" aria-label="Filter by decision">
            {FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                onClick={() => setFilter(f.value)}
                aria-pressed={filter === f.value}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none',
                  filter === f.value ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
          <Button variant={paused ? 'default' : 'outline'} size="sm" onClick={togglePause} aria-pressed={!!paused}>
            {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
            {paused ? 'Resume' : 'Pause'}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => {
              setPaused(null);
              liveFeedStore.clear();
            }}
            aria-label="Clear feed"
            title="Clear feed"
          >
            <Trash2 aria-hidden="true" />
          </Button>
        </CardAction>
      </CardHeader>

      {paused ? (
        <div className="flex items-center justify-between gap-3 border-b bg-amber-50 px-4 py-2 text-xs text-amber-900 dark:bg-amber-400/10 dark:text-amber-200" role="status">
          <span>
            Feed paused · <span className="font-semibold tabular-nums">{formatNumber(pendingSincePause)}</span> new events waiting
          </span>
          <Button variant="link" size="sm" className="h-auto text-xs" onClick={() => setPaused(null)}>
            Resume
          </Button>
        </div>
      ) : null}

      <div className="overflow-x-auto">
        <div className="min-w-[960px]">
          <div className={cn(GRID, 'h-9 border-b bg-muted/40 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase')} aria-hidden="true">
            <span>Time</span>
            <span>Payment</span>
            <span>Customer</span>
            <span className="text-right">Amount</span>
            <span>Channel</span>
            <span>Merchant</span>
            <span>Status</span>
            <span>Risk</span>
            <span>Decision</span>
          </div>
          {rows.length === 0 ? (
            <EmptyState
              icon={Radio}
              title={feed.events.length === 0 ? 'Waiting for payments…' : 'No events match this filter'}
              description={
                feed.events.length === 0
                  ? status === 'connected'
                    ? 'Events appear here the moment payments change state. Start the traffic simulator to see a busy stream.'
                    : 'The real-time channel is not connected yet.'
                  : 'Choose another decision filter.'
              }
              compact
            />
          ) : (
            <div ref={parentRef} className="h-[480px] overflow-y-auto" role="list" aria-label="Live payment events" aria-live="off">
              <div style={{ height: virtualizer.getTotalSize(), position: 'relative', width: '100%' }}>
                {virtualizer.getVirtualItems().map((item) => {
                  const event = rows[item.index];
                  if (!event) return null;
                  const fresh = !paused && now - event.receivedAt < 1_500;
                  return (
                    <div
                      key={item.key}
                      role="listitem"
                      tabIndex={0}
                      aria-label={`${formatTime(event.updatedAt)} payment ${shortId(event.paymentId)} ${event.status}`}
                      onClick={() => navigate(`/analyst/payments/${event.paymentId}`)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') navigate(`/analyst/payments/${event.paymentId}`);
                      }}
                      className={cn(
                        GRID,
                        'absolute top-0 left-0 w-full cursor-pointer border-b text-sm transition-colors hover:bg-muted/40 focus-visible:bg-muted/60 focus-visible:outline-none',
                        fresh && 'animate-row-flash',
                      )}
                      style={{ height: item.size, transform: `translateY(${item.start}px)` }}
                    >
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">{formatTime(event.updatedAt)}</span>
                      <span className="font-mono text-xs">{shortId(event.paymentId)}</span>
                      <span className="truncate">@{event.customerId}</span>
                      <span className="text-right font-medium tabular-nums">{formatMoney(event.amountMinor, event.currency)}</span>
                      <span className="text-xs text-muted-foreground">{channelLabel(event.channel)}</span>
                      <span className="truncate text-xs text-muted-foreground" title={event.merchantCategory ?? 'P2P'}>
                        {event.merchantCategory ? `${event.merchantCategory} · ${mccLabel(event.merchantCategory)}` : 'Person to person'}
                      </span>
                      <span>
                        <StatusBadge status={event.status} />
                      </span>
                      <span>
                        <RiskBadge score={event.riskScore} thresholds={thresholds} compact />
                      </span>
                      <span>{event.decision ? <DecisionBadge decision={event.decision} /> : <span className="text-xs text-muted-foreground">—</span>}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
