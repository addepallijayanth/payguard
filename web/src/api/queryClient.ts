import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { notifyError } from '@/lib/notify';
import { isApiError } from './client';

/** Retry transient failures only; 4xx responses will not change on retry. */
function shouldRetry(failureCount: number, error: unknown): boolean {
  if (isApiError(error)) {
    if (error.status === 0 || error.status === 502 || error.status === 503 || error.status === 504) {
      return failureCount < 2;
    }
    return false;
  }
  return failureCount < 1;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        if (query.meta?.silent) return;
        // First-load failures are rendered inline by <ErrorState>. Toast only when a background
        // refetch fails while stale data is on screen, and only for unexpected errors.
        if (query.state.data === undefined) return;
        if (isApiError(error) && !error.isUnexpected) return;
        notifyError(error, { id: `query-${query.queryHash}` });
      },
    }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        // Components that handle their own errors opt out with an onError handler or meta.silent.
        if (mutation.meta?.silent || mutation.options.onError) return;
        notifyError(error);
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        gcTime: 5 * 60_000,
        retry: shouldRetry,
        retryDelay: (attempt) => Math.min(1_000 * 2 ** attempt, 8_000),
        refetchOnWindowFocus: false,
      },
      mutations: {
        retry: false,
      },
    },
  });
}
