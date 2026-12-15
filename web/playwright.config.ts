import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run against a fully started stack (`docker compose up` from the repo root),
 * reaching the SPA through the web container on http://localhost:3000.
 *
 * Environment overrides:
 *   PAYGUARD_BASE_URL        SPA origin (default http://localhost:3000)
 *   PAYGUARD_KEYCLOAK_URL    Keycloak origin used for API seeding (default http://localhost:8180)
 *   PAYGUARD_E2E_CUSTOMER    customer user (default sanidhya-s); PAYGUARD_E2E_ANALYST analyst (default deepika-p)
 *
 * Passwords follow the realm convention first name + "123!" (see e2e/support.ts).
 */
const baseURL = process.env.PAYGUARD_BASE_URL ?? 'http://localhost:3000';

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
