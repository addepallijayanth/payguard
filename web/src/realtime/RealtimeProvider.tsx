import { createContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { StompManager, type ConnectionStatus, type MessageHandler } from './stompManager';

export interface RealtimeContextValue {
  status: ConnectionStatus;
  subscribe: (destination: string, handler: MessageHandler) => () => void;
}

export const RealtimeContext = createContext<RealtimeContextValue | null>(null);

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const [manager] = useState(() => new StompManager());
  const [status, setStatus] = useState<ConnectionStatus>('connecting');

  useEffect(() => {
    manager.setStatusListener(setStatus);
    manager.start();
    return () => {
      manager.setStatusListener(() => undefined);
      manager.stop();
    };
  }, [manager]);

  const value = useMemo<RealtimeContextValue>(
    () => ({ status, subscribe: manager.subscribe }),
    [status, manager],
  );

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}
