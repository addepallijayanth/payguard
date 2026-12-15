import { describe, expect, it } from 'vitest';
import type { PaymentStatus } from '@/api/types';
import type { LiveEvent } from '@/realtime/liveFeedStore';
import { computeTpsSeries, eventsPerMinute, latestRiskScores, TPS_BUCKET_MS, TPS_WINDOW_MS } from './liveMetrics';

let seq = 0;
function event(paymentId: string, status: PaymentStatus, receivedAt: number, riskScore: number | null = null): LiveEvent {
  seq += 1;
  return {
    eventId: `e${seq}`,
    occurredAt: new Date(receivedAt).toISOString(),
    receivedAt,
    paymentId,
    customerId: 'rohan-k',
    fromAccountId: 'a',
    toAccountId: 'b',
    amountMinor: 100,
    currency: 'INR',
    status,
    riskScore,
    channel: 'WEB',
    createdAt: new Date(receivedAt).toISOString(),
    updatedAt: new Date(receivedAt).toISOString(),
  };
}

describe('computeTpsSeries', () => {
  const now = 1_700_000_005_000; // 5 s into a 10 s bucket

  it('produces one point per 10 s bucket across the 5 minute window', () => {
    const series = computeTpsSeries([], now);
    expect(series).toHaveLength(TPS_WINDOW_MS / TPS_BUCKET_MS);
    expect(series.every((p) => p.tps === 0 && p.flagged === 0)).toBe(true);
  });

  it('counts each payment once and normalises the current bucket by elapsed time', () => {
    const bucketStart = Math.floor(now / TPS_BUCKET_MS) * TPS_BUCKET_MS;
    // Newest first, as stored by the live feed.
    const events = [
      event('p2', 'IN_REVIEW', bucketStart + 3_000),
      event('p2', 'PENDING', bucketStart + 2_000),
      event('p1', 'COMPLETED', bucketStart + 1_500),
      event('p1', 'PENDING', bucketStart + 1_000),
      event('old', 'PENDING', bucketStart - TPS_WINDOW_MS - 1),
    ];
    const last = computeTpsSeries(events, now).at(-1);
    // 2 new payments over 5 elapsed seconds, 1 flagged.
    expect(last).toMatchObject({ t: bucketStart, tps: 0.4, flagged: 0.2 });
  });
});

describe('latestRiskScores / eventsPerMinute', () => {
  it('keeps the newest score per payment', () => {
    const events = [event('p1', 'COMPLETED', 3, 0.12), event('p1', 'APPROVED', 2, 0.1), event('p2', 'DECLINED', 1, 0.93)];
    expect(latestRiskScores(events).sort()).toEqual([0.12, 0.93]);
  });

  it('counts events in the last 60 seconds', () => {
    const now = 100_000;
    const events = [event('a', 'PENDING', now - 1_000), event('b', 'PENDING', now - 59_000), event('c', 'PENDING', now - 61_000)];
    expect(eventsPerMinute(events, now)).toBe(2);
  });
});
