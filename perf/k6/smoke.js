// =====================================================================================================
// PayGuard smoke test (k6): a few complete journeys at a trickle, to prove the stack works end to end
// before a load test, after a deployment, or in the nightly E2E workflow.
//
//   k6 run perf/k6/smoke.js
//   k6 run -e BASE_URL=http://localhost -e KEYCLOAK_URL=http://localhost/auth perf/k6/smoke.js   # kind
//
// Each iteration: list my accounts -> merchant directory -> create a payment (Idempotency-Key) ->
// replay it -> poll until the saga settles. Run from the repository root.
// =====================================================================================================
import http from 'k6/http';
import { check, fail, group, sleep } from 'k6';
import { textSummary } from 'https://jslib.k6.io/k6-summary/0.1.0/index.js';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';
const KEYCLOAK_URL = __ENV.KEYCLOAK_URL || 'http://localhost:8180';
const REALM = __ENV.REALM || 'payguard';
const CLIENT_ID = __ENV.CLIENT_ID || 'payguard-cli';
const SUMMARY_DIR = __ENV.SUMMARY_DIR || 'perf/results';

// Main demo customer Sanidhya-S (local test credentials from infra/keycloak/payguard-realm.json, not secrets).
const USERNAME = 'sanidhya-s';
const PASSWORD = 'Sanidhya123!';
const SANIDHYA_INR = 'a1000000-0000-4000-8000-000000000001'; // PG-000-01-IN
const SWIGGY_INSTAMART = 'b1000000-0000-4000-8000-000000000001'; // PGM-000-01-IN, groceries (MCC 5411)
const SETTLED = ['COMPLETED', 'DECLINED', 'FAILED', 'IN_REVIEW'];

export const options = {
  scenarios: {
    smoke: { executor: 'shared-iterations', vus: 2, iterations: 10, maxDuration: '3m' },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
    // Lenient on purpose: a smoke test runs on cold JVMs.
    'http_req_duration{endpoint:create_payment}': ['p(95)<1000'],
    'http_req_duration{endpoint:read}': ['p(95)<1000'],
  },
};

function uuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export function setup() {
  const res = http.post(
    `${KEYCLOAK_URL}/realms/${REALM}/protocol/openid-connect/token`,
    { grant_type: 'password', client_id: CLIENT_ID, username: USERNAME, password: PASSWORD, scope: 'openid' },
    { tags: { endpoint: 'token' } },
  );
  if (res.status !== 200) {
    fail(`Login failed (${res.status}): is Keycloak up at ${KEYCLOAK_URL}?`);
  }
  return { token: res.json('access_token') };
}

export default function (data) {
  const auth = { Authorization: `Bearer ${data.token}` };

  group('read: accounts and payees', () => {
    const me = http.get(`${BASE_URL}/api/accounts/me`, { headers: auth, tags: { endpoint: 'read' } });
    check(me, {
      'accounts: 200': (r) => r.status === 200,
      'accounts: sanidhya-s owns PG-000-01-IN': (r) =>
        r.status === 200 &&
        r.json().some((a) => a.id === SANIDHYA_INR && a.ownerId === USERNAME && a.accountNumber === 'PG-000-01-IN'),
    });
    const merchants = http.get(`${BASE_URL}/api/accounts/merchants`, { headers: auth, tags: { endpoint: 'read' } });
    check(merchants, { 'merchants: 200': (r) => r.status === 200 && r.json().length > 0 });
  });

  group('write: idempotent payment and saga', () => {
    const key = `k6-smoke-${uuid()}`;
    const body = JSON.stringify({
      fromAccountId: SANIDHYA_INR,
      toAccountId: SWIGGY_INSTAMART,
      amount: (1 + Math.random() * 4).toFixed(2),
      currency: 'INR',
      description: 'k6 smoke test',
      channel: 'WEB',
      deviceId: 'k6-smoke-device',
      ipAddress: '49.36.10.20',
      country: 'IN',
    });
    const headers = Object.assign({ 'Content-Type': 'application/json', 'Idempotency-Key': key }, auth);
    const created = http.post(`${BASE_URL}/api/payments`, body, { headers, tags: { endpoint: 'create_payment' } });
    const accepted = check(created, {
      'create: 202 Accepted': (r) => r.status === 202,
      'create: Location header': (r) => (r.headers['Location'] || '').indexOf('/api/payments/') !== -1,
      'create: not a replay': (r) => r.headers['Idempotency-Replayed'] === 'false',
    });
    if (!accepted) {
      return;
    }
    const id = created.json('id');

    const replay = http.post(`${BASE_URL}/api/payments`, body, { headers, tags: { endpoint: 'create_payment' } });
    check(replay, {
      'replay: same payment returned': (r) => r.status === 202 && r.json('id') === id,
      'replay: Idempotency-Replayed true': (r) => r.headers['Idempotency-Replayed'] === 'true',
    });

    let status = created.json('status');
    for (let i = 0; i < 20 && SETTLED.indexOf(status) === -1; i++) {
      sleep(1);
      const res = http.get(`${BASE_URL}/api/payments/${id}`, {
        headers: auth,
        tags: { endpoint: 'read', name: 'GET /api/payments/{id}' },
      });
      status = res.status === 200 ? res.json('status') : status;
    }
    check(status, { 'saga: settled within ~20 s': (s) => SETTLED.indexOf(s) !== -1 });
  });

  sleep(1);
}

export function handleSummary(data) {
  const text = textSummary(data, { indent: ' ', enableColors: false });
  return {
    stdout: textSummary(data, { indent: ' ', enableColors: true }),
    [`${SUMMARY_DIR}/smoke-summary.json`]: JSON.stringify(data, null, 2),
    [`${SUMMARY_DIR}/summary.txt`]: text,
  };
}
