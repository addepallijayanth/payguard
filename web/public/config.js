/*
 * PayGuard runtime configuration (development defaults).
 *
 * In the container this file is regenerated at start-up by nginx/40-runtime-config.sh from the
 * KEYCLOAK_URL, KEYCLOAK_REALM and KEYCLOAK_CLIENT_ID environment variables, so one image can be
 * promoted across environments without a rebuild. Keep it a plain script (no modules, no secrets).
 */
window.__PAYGUARD_CONFIG__ = {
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
