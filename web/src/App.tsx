import { useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router/dom';
import { Toaster } from 'sonner';
import { createQueryClient } from '@/api/queryClient';
import { AuthProvider } from '@/auth/AuthProvider';
import type { AuthUser } from '@/auth/keycloak';
import { TooltipProvider } from '@/components/ui/tooltip';
import { RealtimeProvider } from '@/realtime/RealtimeProvider';
import type { AppRouter } from '@/router';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { useTheme } from '@/theme/useTheme';

function ThemedToaster() {
  const { resolvedTheme } = useTheme();
  return <Toaster theme={resolvedTheme} position="top-right" richColors closeButton visibleToasts={5} />;
}

interface AppProps {
  user: AuthUser;
  onLogout: () => void;
  router: AppRouter;
}

export default function App({ user, onLogout, router }: AppProps) {
  const [queryClient] = useState(createQueryClient);

  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider user={user} onLogout={onLogout}>
          <RealtimeProvider>
            <TooltipProvider delayDuration={250}>
              <RouterProvider router={router} />
              <ThemedToaster />
            </TooltipProvider>
          </RealtimeProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
