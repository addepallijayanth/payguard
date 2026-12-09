import { Client, type IMessage, type StompSubscription } from '@stomp/stompjs';
import type { WsMessage } from '@/api/types';
import { getTokenProvider } from '@/auth/token';
import { resolveWsUrl } from '@/config';

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline';
export type MessageHandler = (message: WsMessage) => void;

/**
 * Owns one STOMP-over-WebSocket connection for the whole app.
 *
 * - The JWT goes in the STOMP CONNECT frame (`Authorization: Bearer …`) because browsers cannot set
 *   headers on the WebSocket handshake. It is refreshed in `beforeConnect`, so reconnects never
 *   present an expired token.
 * - Components register interest per destination; the manager keeps a single broker subscription per
 *   destination, fans messages out to every handler and re-subscribes after each reconnect.
 */
export class StompManager {
  private client: Client | null = null;
  private readonly handlers = new Map<string, Set<MessageHandler>>();
  private readonly subscriptions = new Map<string, StompSubscription>();
  private hasConnected = false;
  private status: ConnectionStatus = 'offline';
  private statusListener: (status: ConnectionStatus) => void = () => undefined;

  setStatusListener(listener: (status: ConnectionStatus) => void): void {
    this.statusListener = listener;
    listener(this.status);
  }

  getStatus(): ConnectionStatus {
    return this.status;
  }

  private setStatus(status: ConnectionStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.statusListener(status);
  }

  start(): void {
    if (this.client) return;
    this.setStatus('connecting');
    const client: Client = new Client({
      brokerURL: resolveWsUrl(),
      reconnectDelay: 4_000,
      heartbeatIncoming: 10_000,
      heartbeatOutgoing: 10_000,
      debug: () => undefined,
      beforeConnect: async () => {
        if (this.client !== client) return;
        this.setStatus(this.hasConnected ? 'reconnecting' : 'connecting');
        const token = await getTokenProvider().getToken(30);
        client.connectHeaders = token ? { Authorization: `Bearer ${token}` } : {};
      },
      onConnect: () => {
        // Ignore late callbacks from a client that has already been replaced (e.g. StrictMode remount).
        if (this.client !== client) return;
        this.hasConnected = true;
        this.subscriptions.clear();
        for (const destination of this.handlers.keys()) this.brokerSubscribe(destination);
        this.setStatus('connected');
      },
      onStompError: (frame) => {
        console.warn('[stomp] broker error:', frame.headers['message'] ?? frame.body);
      },
      onWebSocketClose: () => {
        if (this.client !== client) return;
        this.subscriptions.clear();
        this.setStatus(client.active ? (this.hasConnected ? 'reconnecting' : 'connecting') : 'offline');
      },
      onWebSocketError: () => {
        // onWebSocketClose follows and drives the status; nothing else to do here.
      },
    });
    this.client = client;
    client.activate();
  }

  stop(): void {
    const client = this.client;
    this.client = null;
    this.subscriptions.clear();
    this.setStatus('offline');
    if (client) void client.deactivate();
  }

  /** Register a handler; returns an unsubscribe function. Safe to call before the socket is open. */
  subscribe = (destination: string, handler: MessageHandler): (() => void) => {
    let set = this.handlers.get(destination);
    if (!set) {
      set = new Set();
      this.handlers.set(destination, set);
    }
    set.add(handler);
    if (this.client?.connected && !this.subscriptions.has(destination)) this.brokerSubscribe(destination);

    return () => {
      const current = this.handlers.get(destination);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.handlers.delete(destination);
        const subscription = this.subscriptions.get(destination);
        this.subscriptions.delete(destination);
        if (subscription && this.client?.connected) {
          try {
            subscription.unsubscribe();
          } catch {
            // Connection dropped between the check and the call: nothing to clean up.
          }
        }
      }
    };
  };

  private brokerSubscribe(destination: string): void {
    const client = this.client;
    if (!client?.connected) return;
    const subscription = client.subscribe(destination, (frame: IMessage) => this.dispatch(destination, frame));
    this.subscriptions.set(destination, subscription);
  }

  private dispatch(destination: string, frame: IMessage): void {
    let message: WsMessage;
    try {
      message = JSON.parse(frame.body) as WsMessage;
    } catch {
      console.warn('[stomp] ignoring non-JSON message on', destination);
      return;
    }
    const set = this.handlers.get(destination);
    if (!set) return;
    for (const handler of set) {
      try {
        handler(message);
      } catch (error) {
        console.error('[stomp] handler failed for', destination, error);
      }
    }
  }
}
