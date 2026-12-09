/**
 * Runtime configuration.
 *
 * Values come from `window.__PAYGUARD_CONFIG__`, which is defined by `/config.js` (loaded by
 * index.html before the app bundle). The container regenerates that file from environment
 * variables at start-up, so the same image works in every environment without a rebuild.
 */
export interface PlatformLinks {
  grafana: string;
  kafkaUi: string;
  swagger: string;
  keycloak: string;
}

export interface PayGuardConfig {
  keycloakUrl: string;
  realm: string;
  clientId: string;
  /** Prefix for REST calls. Empty string means "same origin" (nginx or the Vite proxy). */
  apiBaseUrl: string;
  /** Optional explicit STOMP endpoint; derived from the page location when absent. */
  wsUrl?: string;
  /** Free-text environment label shown in the top bar, e.g. "local", "kind", "staging". */
  environment: string;
  links: PlatformLinks;
}

type RuntimeConfig = Partial<Omit<PayGuardConfig, 'links'>> & { links?: Partial<PlatformLinks> };

declare global {
  interface Window {
    __PAYGUARD_CONFIG__?: RuntimeConfig;
  }
}

const DEFAULTS: PayGuardConfig = {
  keycloakUrl: 'http://localhost:8180',
  realm: 'payguard',
  clientId: 'payguard-web',
  apiBaseUrl: '',
  environment: 'local',
  links: {
    grafana: 'http://localhost:3001',
    kafkaUi: 'http://localhost:8090',
    swagger: 'http://localhost:8080/swagger-ui.html',
    keycloak: 'http://localhost:8180/admin/master/console/#/payguard',
  },
};

function pick(value: string | undefined, fallback: string): string {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
}

function load(): PayGuardConfig {
  const runtime: RuntimeConfig =
    typeof window !== 'undefined' && window.__PAYGUARD_CONFIG__ ? window.__PAYGUARD_CONFIG__ : {};
  const links = runtime.links ?? {};
  return {
    keycloakUrl: pick(runtime.keycloakUrl, DEFAULTS.keycloakUrl).replace(/\/+$/, ''),
    realm: pick(runtime.realm, DEFAULTS.realm),
    clientId: pick(runtime.clientId, DEFAULTS.clientId),
    // An empty apiBaseUrl is meaningful (same origin), so only trim trailing slashes.
    apiBaseUrl: (runtime.apiBaseUrl ?? DEFAULTS.apiBaseUrl).trim().replace(/\/+$/, ''),
    wsUrl: runtime.wsUrl && runtime.wsUrl.trim() !== '' ? runtime.wsUrl.trim() : undefined,
    environment: pick(runtime.environment, DEFAULTS.environment),
    links: {
      grafana: pick(links.grafana, DEFAULTS.links.grafana),
      kafkaUi: pick(links.kafkaUi, DEFAULTS.links.kafkaUi),
      swagger: pick(links.swagger, DEFAULTS.links.swagger),
      keycloak: pick(links.keycloak, DEFAULTS.links.keycloak),
    },
  };
}

export const config: PayGuardConfig = load();

/**
 * STOMP endpoint. Uses the explicit `wsUrl` when configured, otherwise follows `apiBaseUrl`
 * when it is absolute, otherwise the current page origin: ws(s)://<host>/ws.
 */
export function resolveWsUrl(cfg: PayGuardConfig = config, location: Location = window.location): string {
  if (cfg.wsUrl) return cfg.wsUrl;
  if (/^https?:\/\//i.test(cfg.apiBaseUrl)) {
    const url = new URL(cfg.apiBaseUrl);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/ws`;
    url.search = '';
    url.hash = '';
    return url.toString();
  }
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${location.host}/ws`;
}
