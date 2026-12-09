import { isRouteErrorResponse, useRouteError } from 'react-router';
import { RefreshCw, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** Router-level error boundary: failed lazy chunks (after a redeploy) and unexpected render errors. */
export default function RouteErrorPage() {
  const error = useRouteError();
  const chunkError =
    error instanceof Error && /dynamically imported module|Importing a module script failed|Failed to fetch/i.test(error.message);
  const title = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : chunkError
      ? 'A new version of PayGuard is available'
      : 'Something went wrong';
  const detail = chunkError
    ? 'Reload the page to get the latest version.'
    : error instanceof Error
      ? error.message
      : 'An unexpected error occurred while rendering this page.';

  return (
    <div className="flex min-h-svh items-center justify-center bg-background p-6">
      <div className="w-full max-w-md space-y-4 rounded-xl border bg-card p-8 text-center shadow-sm">
        <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-amber-50 text-amber-600 dark:bg-amber-400/10 dark:text-amber-300">
          <TriangleAlert className="size-6" aria-hidden="true" />
        </div>
        <h1 className="text-lg font-semibold">{title}</h1>
        <p className="text-sm break-words text-muted-foreground">{detail}</p>
        <Button onClick={() => window.location.reload()}>
          <RefreshCw aria-hidden="true" />
          Reload
        </Button>
      </div>
    </div>
  );
}
