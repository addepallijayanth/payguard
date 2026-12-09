import type { TpsPoint } from '@/components/charts/TpsChart';
import type { LiveEvent } from '@/realtime/liveFeedStore';

export const TPS_WINDOW_MS = 5 * 60_000;
export const TPS_BUCKET_MS = 10_000;

/**
 * Throughput series over the last five minutes in 10-second buckets, from the live event buffer.
 * A payment counts as "new" the first time its id appears in the buffer (robust even if the
 * PENDING event was missed), and as "flagged" when it moves to IN_REVIEW or DECLINED.
 */
export function computeTpsSeries(events: readonly LiveEvent[], now: number): TpsPoint[] {
  const currentBucket = Math.floor(now / TPS_BUCKET_MS) * TPS_BUCKET_MS;
  const start = currentBucket - TPS_WINDOW_MS + TPS_BUCKET_MS;
  const buckets = new Map<number, { created: number; flagged: number }>();
  for (let t = start; t <= currentBucket; t += TPS_BUCKET_MS) buckets.set(t, { created: 0, flagged: 0 });

  const seen = new Set<string>();
  // Events are stored newest first; walk oldest to newest so "first seen" is meaningful.
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    const isNew = !seen.has(event.paymentId);
    seen.add(event.paymentId);
    if (event.receivedAt < start) continue;
    const bucket = buckets.get(Math.floor(event.receivedAt / TPS_BUCKET_MS) * TPS_BUCKET_MS);
    if (!bucket) continue;
    if (isNew) bucket.created += 1;
    if (event.status === 'IN_REVIEW' || event.status === 'DECLINED') bucket.flagged += 1;
  }

  const bucketSeconds = TPS_BUCKET_MS / 1000;
  return [...buckets.entries()].map(([t, b]) => {
    // The current bucket is still filling: divide by the elapsed time, not the full width.
    const seconds = t === currentBucket ? Math.max(1, (now - t) / 1000) : bucketSeconds;
    return { t, tps: round2(b.created / seconds), flagged: round2(b.flagged / seconds) };
  });
}

/** Latest risk score per payment from the buffer (one value per payment, not per event). */
export function latestRiskScores(events: readonly LiveEvent[]): number[] {
  const byPayment = new Map<string, number>();
  for (const event of events) {
    if (event.riskScore === null || event.riskScore === undefined || byPayment.has(event.paymentId)) continue;
    byPayment.set(event.paymentId, event.riskScore);
  }
  return [...byPayment.values()];
}

/** Events received in the last minute (for the feed header rate). */
export function eventsPerMinute(events: readonly LiveEvent[], now: number): number {
  let count = 0;
  for (const event of events) {
    if (now - event.receivedAt > 60_000) break;
    count += 1;
  }
  return count;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
