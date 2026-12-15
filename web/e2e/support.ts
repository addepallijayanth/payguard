import { expect, type APIRequestContext, type Page } from '@playwright/test';

/**
 * Demo identities come from the Keycloak realm (contracts section 4). Passwords follow the realm convention
 * first name + "123!" (sanidhya-s signs in with Sanidhya123!): documented test values for the local stack.
 * Never use real credentials.
 */
export const env = {
  baseUrl: process.env.PAYGUARD_BASE_URL ?? 'http://localhost:3000',
  keycloakUrl: (process.env.PAYGUARD_KEYCLOAK_URL ?? 'http://localhost:8180').replace(/\/+$/, ''),
  realm: process.env.PAYGUARD_KEYCLOAK_REALM ?? 'payguard',
  cliClientId: process.env.PAYGUARD_CLI_CLIENT_ID ?? 'payguard-cli',
  /** Sanidhya Sharma (PG-000-01-IN, PG-000-01-US). */
  customer: process.env.PAYGUARD_E2E_CUSTOMER ?? 'sanidhya-s',
  /** Deepika Pilli, fraud analyst. */
  analyst: process.env.PAYGUARD_E2E_ANALYST ?? 'deepika-p',
  /** Customer used to generate a review case through a velocity burst: Rohan Kulkarni, PG-000-06-IN. */
  seedCustomer: process.env.PAYGUARD_E2E_SEED_CUSTOMER ?? 'rohan-k',
  seedAccount: process.env.PAYGUARD_E2E_SEED_ACCOUNT ?? 'a1000000-0000-4000-8000-000000000006',
};

/** Realm password convention: capitalised first name + "123!". priyanka-s is the one exception (Priya123!). */
export function demoPassword(username: string): string {
  const user = username.trim().toLowerCase();
  if (user === 'priyanka-s') return 'Priya123!';
  const first = user.split('-')[0];
  return `${first.charAt(0).toUpperCase()}${first.slice(1)}123!`;
}

export const MERCHANTS = {
  /** Swiggy Instamart, PGM-000-01-IN (groceries, MCC 5411). */
  swiggyInstamart: 'b1000000-0000-4000-8000-000000000001',
  /** Zomato, PGM-000-02-IN (food delivery, MCC 5814). */
  zomato: 'b1000000-0000-4000-8000-000000000002',
};

/** Log in through the Keycloak hosted login page (Authorization Code + PKCE, driven by the SPA). */
export async function login(page: Page, username: string, password = demoPassword(username)): Promise<void> {
  await page.goto('/');
  const usernameField = page.locator('#username');
  await usernameField.waitFor({ state: 'visible', timeout: 30_000 });
  await usernameField.fill(username);
  await page.locator('#password').fill(password);
  await page.locator('#kc-login').click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible({ timeout: 30_000 });
}

/** Direct-access-grant token from the dev-only CLI client, for seeding data through the API. */
export async function passwordGrant(
  request: APIRequestContext,
  username: string,
  password = demoPassword(username),
): Promise<string> {
  const res = await request.post(`${env.keycloakUrl}/realms/${env.realm}/protocol/openid-connect/token`, {
    form: { grant_type: 'password', client_id: env.cliClientId, username, password },
  });
  expect(res.ok(), `token request for ${username} returned ${res.status()}`).toBeTruthy();
  const body = (await res.json()) as { access_token?: string };
  if (!body.access_token) throw new Error(`No access token for ${username}`);
  return body.access_token;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface CaseLike {
  id: string;
  status: string;
}

/**
 * Produce an open fraud case deterministically: a burst of small payments from one account trips
 * the VELOCITY_BURST rule (velocity_1m > 5), the saga moves the payment to IN_REVIEW and the
 * case-service opens a case. Falls back to any open case (e.g. created by the traffic simulator).
 */
export async function ensureOpenCase(request: APIRequestContext): Promise<string> {
  const customerToken = await passwordGrant(request, env.seedCustomer);
  const analystToken = await passwordGrant(request, env.analyst);
  const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

  const paymentIds: string[] = [];
  for (let i = 0; i < 8; i++) {
    const res = await request.post('/api/payments', {
      headers: { Authorization: `Bearer ${customerToken}`, 'Idempotency-Key': `e2e-${run}-${i}` },
      data: {
        fromAccountId: env.seedAccount,
        toAccountId: MERCHANTS.zomato,
        amount: '10.00',
        currency: 'INR',
        description: `E2E velocity ${i + 1}`,
        channel: 'WEB',
      },
    });
    expect(res.status(), 'POST /api/payments should return 202').toBe(202);
    const body = (await res.json().catch(() => ({}))) as { id?: string };
    const id = body.id ?? res.headers()['location']?.split('/').pop();
    if (id) paymentIds.push(id);
  }

  const auth = { Authorization: `Bearer ${analystToken}` };
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    for (const paymentId of paymentIds) {
      const res = await request.get(`/api/cases/by-payment/${paymentId}`, { headers: auth });
      if (res.ok()) {
        const found = (await res.json()) as CaseLike;
        if (found.status !== 'RESOLVED') return found.id;
      }
    }
    await sleep(2_000);
  }

  const fallback = await request.get('/api/cases?status=OPEN&size=1', { headers: auth });
  if (fallback.ok()) {
    const page = (await fallback.json()) as { content?: CaseLike[] };
    const first = page.content?.[0];
    if (first) return first.id;
  }
  throw new Error('Could not obtain an open case. Is the fraud-service running and are the default rules loaded?');
}
