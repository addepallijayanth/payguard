import { useContext, useEffect, useRef } from 'react';
import type { WsMessage } from '@/api/types';
import { RealtimeContext, type RealtimeContextValue } from './RealtimeProvider';

const offline: RealtimeContextValue = {
  status: 'offline',
  subscribe: () => () => undefined,
};

/** Connection status and subscribe function. Falls back to "offline" outside the provider (tests). */
export function useRealtime(): RealtimeContextValue {
  return useContext(RealtimeContext) ?? offline;
}

/**
 * Subscribe to a STOMP destination for the lifetime of the component. The latest handler is
 * always used without re-subscribing on every render. Pass `null` to disable.
 */
export function useStompSubscription<T>(destination: string | null, handler: (message: WsMessage<T>) => void): void {
  const { subscribe } = useRealtime();
  const handlerRef = useRef(handler);

  useEffect(() => {
    handlerRef.current = handler;
  });

  useEffect(() => {
    if (!destination) return undefined;
    return subscribe(destination, (message) => handlerRef.current(message as WsMessage<T>));
  }, [destination, subscribe]);
}
