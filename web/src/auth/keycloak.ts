import Keycloak from 'keycloak-js';
import { config } from '@/config';
import { initials } from '@/lib/format';
import { isRole, type Role } from './roles';
import { setTokenProvider } from './token';

/**
 * Keycloak OIDC adapter: Authorization Code + PKCE (S256) with the public client `payguard-web`.
 * Tokens live in memory only (never in localStorage) and are refreshed ahead of expiry.
 */
export const keycloak = new Keycloak({
  url: config.keycloakUrl,
  realm: config.realm,
  clientId: config.clientId,
});

export interface AuthUser {
  username: string;
  name: string;
  email?: string;
  roles: Role[];
  initials: string;
}

const REFRESH_CHECK_MS = 20_000;
let refreshTimer: number | undefined;
let redirecting = false;

function redirectToLogin(): void {
  if (redirecting) return;
  redirecting = true;
  void keycloak.login({ redirectUri: window.location.href });
}

async function getToken(minValiditySeconds = 30): Promise<string | undefined> {
  if (!keycloak.authenticated) return undefined;
  try {
    await keycloak.updateToken(minValiditySeconds);
  } catch {
    // Refresh token expired or revoked: the session cannot be recovered silently.
    redirectToLogin();
  }
  return keycloak.token;
}

async function forceRefresh(): Promise<boolean> {
  try {
    await keycloak.updateToken(-1);
    return true;
  } catch {
    return false;
  }
}

/**
 * Initialise the adapter. With `login-required` an anonymous visitor is redirected to the Keycloak
 * login page, so the returned promise only resolves for authenticated users.
 */
export async function initAuth(): Promise<AuthUser> {
  keycloak.onTokenExpired = () => {
    void getToken(30);
  };
  keycloak.onAuthRefreshError = () => {
    redirectToLogin();
  };

  const authenticated = await keycloak.init({
    onLoad: 'login-required',
    pkceMethod: 'S256',
    checkLoginIframe: false,
    responseMode: 'fragment',
  });

  if (!authenticated) {
    redirectToLogin();
    // Keep the app in its splash state while the browser navigates to Keycloak.
    return new Promise<AuthUser>(() => undefined);
  }

  setTokenProvider({ getToken, forceRefresh, onUnauthorized: redirectToLogin });

  window.clearInterval(refreshTimer);
  refreshTimer = window.setInterval(() => {
    void getToken(60);
  }, REFRESH_CHECK_MS);

  return currentUser();
}

export function currentUser(): AuthUser {
  const token = (keycloak.tokenParsed ?? {}) as unknown as Record<string, unknown>;
  const idToken = (keycloak.idTokenParsed ?? {}) as unknown as Record<string, unknown>;
  const realmAccess = token.realm_access as { roles?: unknown } | undefined;
  const rolesClaim = realmAccess?.roles;
  const rawRoles: unknown[] = Array.isArray(rolesClaim) ? rolesClaim : [];
  const roles = rawRoles.filter((r): r is string => typeof r === 'string').filter(isRole);

  const username = String(token.preferred_username ?? idToken.preferred_username ?? token.sub ?? 'user');
  const givenName = (idToken.given_name ?? token.given_name) as string | undefined;
  const familyName = (idToken.family_name ?? token.family_name) as string | undefined;
  const fullName = (idToken.name ?? token.name) as string | undefined;
  const name = fullName || [givenName, familyName].filter(Boolean).join(' ') || username;
  const email = (idToken.email ?? token.email) as string | undefined;

  return { username, name, email, roles, initials: initials(name) };
}

export function logout(): void {
  window.clearInterval(refreshTimer);
  void keycloak.logout({ redirectUri: `${window.location.origin}/` });
}

/** Link to the user's Keycloak account console (profile, password, sessions). */
export function accountConsoleUrl(): string {
  return `${config.keycloakUrl}/realms/${encodeURIComponent(config.realm)}/account`;
}
