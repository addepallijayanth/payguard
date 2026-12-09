import { useSyncExternalStore } from 'react';
import type { PaymentStatusChangedEvent, WsMessage } from '@/api/types';

export interface LiveEvent extends PaymentStatusChangedEvent {
  eventId: string;
  occurredAt: string;
  /** Client receive time (ms), used for TPS bucketing so server clock skew does not matter. */
  receivedAt: number;
}

export interface LiveFeedSnapshot {
  /** Newest first, capped at {@link MAX_EVENTS}. */
  events: LiveEvent[];
  /** Total events received since the session started (not capped). */
  totalReceived: number;
  startedAt: number;
}

const MAX_EVENTS = 2_000;
const FLUSH_INTERVAL_MS = 250;

/**
 * Session-wide buffer of `PaymentStatusChanged` events from `/topic/payments`.
 *
 * It lives outside React so the live monitor keeps its history (and the TPS chart keeps filling)
 * while the analyst works on other pages. Incoming events are batched and published at most four
 * times a second, so a busy simulator does not re-render the dashboard on every message.
 */
class LiveFeedStore {
  private snapshot: LiveFeedSnapshot = { events: [], totalReceived: 0, startedAt: Date.now() };
  private pending: LiveEvent[] = [];
  private readonly seen = new Set<string>();
  private readonly seenOrder: string[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<() => void>();

  push(message: WsMessage<PaymentStatusChangedEvent>): void {
    if (!message?.data?.paymentId) return;
    const key = message.eventId || `${message.data.paymentId}:${message.data.status}:${message.data.updatedAt}`;
    if (this.seen.has(key)) return; // at-least-once delivery: drop duplicates
    this.seen.add(key);
    this.seenOrder.push(key);
    if (this.seenOrder.length > MAX_EVENTS * 2) {
      const old = this.seenOrder.splice(0, MAX_EVENTS);
      for (const k of old) this.seen.delete(k);
    }
    this.pending.push({
      ...message.data,
      eventId: key,
      occurredAt: message.occurredAt ?? message.data.updatedAt,
      receivedAt: Date.now(),
    });
    if (!this.timer) this.timer = setTimeout(() => this.flush(), FLUSH_INTERVAL_MS);
  }

  private flush(): void {
    this.timer = null;
    if (this.pending.length === 0) return;
    const incoming = this.pending.reverse();
    this.pending = [];
    this.snapshot = {
      events: [...incoming, ...this.snapshot.events].slice(0, MAX_EVENTS),
      totalReceived: this.snapshot.totalReceived + incoming.length,
      startedAt: this.snapshot.startedAt,
    };
    for (const listener of this.listeners) listener();
  }

  clear(): void {
    this.pending = [];
    this.snapshot = { events: [], totalReceived: 0, startedAt: Date.now() };
    for (const listener of this.listeners) listener();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): LiveFeedSnapshot => this.snapshot;
}

export const liveFeedStore = new LiveFeedStore();

export function useLiveFeed(): LiveFeedSnapshot {
  return useSyncExternalStore(liveFeedStore.subscribe, liveFeedStore.getSnapshot, liveFeedStore.getSnapshot);
}
