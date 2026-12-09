/**
 * Indirection between the HTTP/WebSocket clients and the identity provider.
 *
 * The Keycloak adapter registers itself here after login (see auth/keycloak.ts). Keeping the API
 * client unaware of Keycloak makes it trivial to unit test and to swap identity providers.
 */
export interface TokenProvider {
  /** Returns a non-expired access token (refreshing it if it expires within `minValiditySeconds`). Never throws. */
  getToken(minValiditySeconds?: number): Promise<string | undefined>;
  /** Forces a refresh, e.g. after a 401. Resolves `false` when the session is gone. */
  forceRefresh(): Promise<boolean>;
  /** Called when the session cannot be recovered; typically redirects to the login page. */
  onUnauthorized(): void;
}

const anonymous: TokenProvider = {
  getToken: async () => undefined,
  forceRefresh: async () => false,
  onUnauthorized: () => undefined,
};

let current: TokenProvider = anonymous;

export function setTokenProvider(provider: TokenProvider): void {
  current = provider;
}

export function getTokenProvider(): TokenProvider {
  return current;
}

export function resetTokenProvider(): void {
  current = anonymous;
}
