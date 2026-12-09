import type { ReactNode } from 'react';
import { CircleAlert, Inbox, RefreshCw, ShieldX, WifiOff } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { isApiError } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/misc';
import { cn } from '@/lib/utils';
import { CopyButton } from './CopyButton';

interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  compact?: boolean;
}

export function EmptyState({ icon: Icon = Inbox, title, description, action, className, compact = false }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center',
        compact ? 'gap-2 px-4 py-8' : 'gap-3 px-6 py-14',
        className,
      )}
    >
      <div className="flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground ring-8 ring-muted/40">
        <Icon className="size-5" aria-hidden="true" />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium">{title}</p>
        {description ? <div className="mx-auto max-w-sm text-sm text-muted-foreground">{description}</div> : null}
      </div>
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}

interface ErrorStateProps {
  error: unknown;
  title?: string;
  onRetry?: () => void;
  className?: string;
  compact?: boolean;
}

/** Inline error with the problem+json detail and the correlation id (copyable). */
export function ErrorState({ error, title, onRetry, className, compact = false }: ErrorStateProps) {
  const api = isApiError(error) ? error : null;
  const Icon = api?.isNetworkError ? WifiOff : api?.status === 403 ? ShieldX : CircleAlert;
  const heading = title ?? api?.title ?? 'Something went wrong';
  const detail =
    api?.detail ??
    (api?.status === 404
      ? 'It may have been removed, or you may not have access to it.'
      : api?.isNetworkError
        ? 'The PayGuard API could not be reached.'
        : error instanceof Error
          ? error.message
          : undefined);

  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center gap-3 text-center',
        compact ? 'px-4 py-6' : 'px-6 py-12',
        className,
      )}
    >
      <div className="flex size-11 items-center justify-center rounded-full bg-rose-50 text-rose-600 ring-8 ring-rose-50/50 dark:bg-rose-400/10 dark:text-rose-300 dark:ring-rose-400/5">
        <Icon className="size-5" aria-hidden="true" />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium">{heading}</p>
        {detail ? <p className="mx-auto max-w-md text-sm text-muted-foreground">{detail}</p> : null}
        {api?.correlationId ? (
          <div className="flex items-center justify-center gap-1 text-xs text-muted-foreground">
            <span>Reference</span>
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono">{api.correlationId}</code>
            <CopyButton value={api.correlationId} label="Copy reference" />
          </div>
        ) : null}
      </div>
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw aria-hidden="true" />
          Try again
        </Button>
      ) : null}
    </div>
  );
}

/** Generic page-level loading skeleton used as the Suspense fallback for lazy pages. */
export function PageSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading page">
      <div className="space-y-2">
        <Skeleton className="h-7 w-56" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-80 rounded-xl" />
    </div>
  );
}

export function CardSkeleton({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn('space-y-3 p-5', className)} aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className={cn('h-4', i === 0 ? 'w-1/3' : i % 2 ? 'w-full' : 'w-4/5')} />
      ))}
    </div>
  );
}
