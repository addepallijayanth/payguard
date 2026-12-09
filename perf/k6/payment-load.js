// =====================================================================================================
// PayGuard payment load test (k6).
//
// Open model: the ramping-arrival-rate executor starts new payments at a fixed rate whatever the response
// times are, which is how real payment traffic behaves (a closed "N users in a loop" model hides latency
// problems because slow responses also slow down the load).
//
//   k6 run perf/k6/payment-load.js                                   # Docker Compose stack
//   k6 run -e BASE_URL=http://localhost -e KEYCLOAK_URL=http://localhost/auth perf/k6/payment-load.js   # kind
//   k6 run -e PEAK_RATE=100 -e SUSTAIN=5m perf/k6/payment-load.js    # push harder
//
// Run from the repository root (summaries are written to perf/results/). Works with k6 v1.x and v2.x.
// =====================================================================================================
import http from 'k6/http';
import { check, fail } from 'k6';
import { Counter } from 'k6/metrics';
import { textSummary } from 'https://jslib.k6.io/k6-summary/0.1.0/index.js';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';
const KEYCLOAK_URL = __ENV.KEYCLOAK_URL || 'http://localhost:8180';
const REALM = __ENV.REALM || 'payguard';
const CLIENT_ID = __ENV.CLIENT_ID || 'payguard-cli';
// Local demo password from infra/keycloak/payguard-realm.json (test value, not a secret).
const PASSWORD = __ENV.PAYGUARD_DEMO_PASSWORD || 'PayGuard-2026';
const CUSTOMERS = Math.min(Number(__ENV.CUSTOMERS || 20), 20); // cust01..cust20 exist in the realm and seed data
const PEAK_RATE = Number(__ENV.PEAK_RATE || 50); // payments per second at peak
const SUSTAIN = __ENV.SUSTAIN || '3m';
const SUMMARY_DIR = __ENV.SUMMARY_DIR || 'perf/results';

// Low-risk merchants (seed data, docs/contracts.md section 5): groceries, cafe, utilities, streaming.
const MERCHANTS = [
  'b1000000-0000-4000-8000-000000000001',
  'b1000000-0000-4000-8000-000000000002',
  'b1000000-0000-4000-8000-000000000003',
  'b1000000-0000-4000-8000-000000000004',
];
const CHANNELS = ['WEB', 'MOBILE', 'API'];

const paymentsAccepted = new Counter('payments_accepted');
const paymentsRejected = new Counter('payments_rejected');

export const options = {
  scenarios: {
    payments: {
      executor: 'ramping-arrival-rate',
      startRate: Math.max(1, Math.round(PEAK_RATE * 0.1)),
      timeUnit: '1s',
      preAllocatedVUs: Math.max(20, PEAK_RATE),
      maxVUs: Math.max(100, PEAK_RATE * 4),
      stages: [
        { target: Math.round(PEAK_RATE * 0.4), duration: '1m' }, // warm-up: JIT, connection pools, caches
        { target: PEAK_RATE, duration: '2m' }, // ramp to peak
        { target: PEAK_RATE, duration: SUSTAIN }, // sustain
        { target: 0, duration: '30s' }, // ramp down
      ],
      exec: 'createPayment',
    },
  },
  thresholds: {
    // SLOs (also used by the HighP99Latency alert and the Grafana platform dashboard).
    http_req_failed: ['rate<0.01'],
    'http_req_duration{endpoint:create_payment}': ['p(95)<300', 'p(99)<800'],
    checks: ['rate>0.99'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  userAgent: 'payguard-k6/1.0',
};

function customer(n) {
  const nn = String(n).padStart(2, '0');
  return { user: `cust${nn}`, account: `a2000000-0000-4000-8000-0000000000${nn}` };
}

function uuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function login(user) {
  const res = http.post(
    `${KEYCLOAK_URL}/realms/${REALM}/protocol/openid-connect/token`,
    { grant_type: 'password', client_id: CLIENT_ID, username: user, password: PASSWORD, scope: 'openid' },
    { tags: { endpoint: 'token' } },
  );
  if (res.status !== 200) {
    return null;
  }
  return res.json('access_token');
}

// setup() runs once: one access token per simulated customer (tokens live 15 minutes).
export function setup() {
  const tokens = {};
  for (let i = 1; i <= CUSTOMERS; i++) {
    const { user } = customer(i);
    const token = login(user);
    if (!token) {
      fail(`Login failed for ${user}: is Keycloak up at ${KEYCLOAK_URL} with the payguard realm imported?`);
    }
    tokens[user] = token;
  }
  return { tokens };
}

// Per-VU token cache so a long run survives the 15-minute token lifetime (re-login on 401).
const refreshed = {};

export function createPayment(data) {
  const n = 1 + Math.floor(Math.random() * CUSTOMERS);
  const { user, account } = customer(n);
  // 70% card-style payments to merchants, 30% person-to-person to the next customer (keeps balances circulating).
  const toAccountId =
    Math.random() < 0.3 ? customer((n % CUSTOMERS) + 1).account : MERCHANTS[Math.floor(Math.random() * MERCHANTS.length)];
  const amount = (1 + Math.random() * 19).toFixed(2); // 1.00 - 20.00 INR: small enough never to drain a balance
  const body = JSON.stringify({
    fromAccountId: account,
    toAccountId,
    amount,
    currency: 'INR',
    description: 'k6 load test',
    channel: CHANNELS[Math.floor(Math.random() * CHANNELS.length)],
    deviceId: `k6-device-${n}`,
    ipAddress: `49.36.${n}.${10 + (__VU % 200)}`,
    country: 'IN',
  });

  const send = (token) =>
    http.post(`${BASE_URL}/api/payments`, body, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `k6-${uuid()}`,
      },
      tags: { endpoint: 'create_payment' },
    });

  let res = send(refreshed[user] || data.tokens[user]);
  if (res.status === 401) {
    const token = login(user);
    if (token) {
      refreshed[user] = token;
      res = send(token);
    }
  }

  const ok = check(res, {
    'payment accepted (202)': (r) => r.status === 202,
    'response has a payment id': (r) => r.status === 202 && typeof r.json('id') === 'string',
    'first attempt is not a replay': (r) => r.headers['Idempotency-Replayed'] === 'false',
  });
  if (ok) {
    paymentsAccepted.add(1);
  } else {
    paymentsRejected.add(1, { status: String(res.status) });
  }
}

export function handleSummary(data) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const text = textSummary(data, { indent: ' ', enableColors: false });
  const json = JSON.stringify(data, null, 2);
  return {
    stdout: textSummary(data, { indent: ' ', enableColors: true }),
    [`${SUMMARY_DIR}/payment-load-${stamp}.json`]: json,
    [`${SUMMARY_DIR}/payment-load-${stamp}.txt`]: text,
    [`${SUMMARY_DIR}/summary.json`]: json,
    [`${SUMMARY_DIR}/summary.txt`]: text,
  };
}
