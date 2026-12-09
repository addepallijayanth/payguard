import { expect, test } from '@playwright/test';
import { env, login } from './support';

test.describe('Customer', () => {
  test('sends a payment to a merchant and watches it complete', async ({ page }) => {
    await login(page, env.customer);

    await page.goto('/app/send');
    await expect(page.getByRole('heading', { name: 'Send money' })).toBeVisible();

    // The first active INR account is pre-selected.
    await expect(page.getByLabel('From account')).toContainText('INR');

    await page.getByRole('radio', { name: /Fresh Mart Grocery/ }).click();
    await page.getByLabel('Amount').fill('125.50');
    await page.getByLabel(/Description/).fill(`E2E groceries ${Date.now()}`);
    await page.getByRole('button', { name: 'Send payment', exact: true }).click();

    // 202 Accepted -> the SPA navigates to the live payment page.
    await page.waitForURL(/\/app\/payments\/[0-9a-f-]{36}$/, { timeout: 30_000 });
    const status = page.getByTestId('payment-status');
    await expect(status).toBeVisible();

    // Saga: PENDING -> FUNDS_RESERVED -> APPROVED -> COMPLETED (STOMP push, polling fallback).
    await expect(status).toHaveAttribute('data-status', 'COMPLETED', { timeout: 60_000 });
    await expect(page.getByText(/End to end in/)).toBeVisible();
    await expect(page.getByRole('list', { name: 'Payment progress' })).toContainText('Completed');
  });
});
