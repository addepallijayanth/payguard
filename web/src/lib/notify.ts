import { toast } from 'sonner';
import { isApiError } from '@/api/client';
import { copyToClipboard } from './clipboard';

interface NotifyOptions {
  /** Deduplicate repeated failures of the same query into one toast. */
  id?: string;
  /** Title used when the error is not an ApiError. */
  fallbackTitle?: string;
}

/**
 * Error toast that always surfaces the correlation id, so a user can quote it to support and an
 * engineer can find the request in Loki/Tempo straight away.
 */
export function notifyError(error: unknown, options: NotifyOptions = {}): void {
  if (isApiError(error)) {
    const ref = error.correlationId;
    const parts = [error.detail, ref ? `Ref ${ref}` : undefined].filter(Boolean);
    toast.error(error.title, {
      id: options.id,
      description: parts.join(' · ') || undefined,
      action: ref
        ? {
            label: 'Copy ref',
            onClick: () => {
              void copyToClipboard(ref);
            },
          }
        : undefined,
    });
    return;
  }
  const message = error instanceof Error ? error.message : String(error);
  toast.error(options.fallbackTitle ?? 'Something went wrong', { id: options.id, description: message });
}

export function notifySuccess(title: string, description?: string): void {
  toast.success(title, { description });
}
