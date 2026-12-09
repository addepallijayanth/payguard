import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { z } from 'zod';
import '@fontsource-variable/inter';
import './index.css';
import App from './App';
import { initAuth, logout } from './auth/keycloak';
import { config } from './config';
import { createAppRouter } from './router';

// Zod 4 compiles object parsers with `new Function` when allowed. The production CSP forbids
// 'unsafe-eval', so opt into the interpreter up front instead of triggering CSP violations.
z.config({ jitless: true });

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element');
const root = createRoot(container);

function renderAuthError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? 'Unknown error');
  root.render(
    <StrictMode>
      <div className="flex min-h-svh items-center justify-center bg-background p-6">
        <div className="w-full max-w-md space-y-4 rounded-xl border bg-card p-8 text-center shadow-sm">
          <h1 className="text-lg font-semibold">Can&apos;t reach the sign-in service</h1>
          <p className="text-sm text-muted-foreground">
            PayGuard uses Keycloak at <code className="font-mono">{config.keycloakUrl}</code> (realm{' '}
            <code className="font-mono">{config.realm}</code>). Check that it is running and that this origin is an allowed redirect
            URI for the <code className="font-mono">{config.clientId}</code> client.
          </p>
          <p className="rounded-md bg-muted px-3 py-2 font-mono text-xs break-words text-muted-foreground">{message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            Try again
          </button>
        </div>
      </div>
    </StrictMode>,
  );
}

initAuth()
  .then((user) => {
    const router = createAppRouter();
    root.render(
      <StrictMode>
        <App user={user} onLogout={logout} router={router} />
      </StrictMode>,
    );
  })
  .catch(renderAuthError);
