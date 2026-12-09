import { expect, test } from '@playwright/test';
import { ensureOpenCase, env, login } from './support';

test.describe('Fraud analyst', () => {
  test('approves a case held for review', async ({ page, request }) => {
    const caseId = await ensureOpenCase(request);

    await login(page, env.analyst);
    await page.goto(`/analyst/cases/${caseId}`);

    const caseStatus = page.getByTestId('case-status');
    await expect(caseStatus).toHaveAttribute('data-status', /^(OPEN|IN_PROGRESS)$/, { timeout: 20_000 });

    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Approve payment' });
    await expect(dialog).toBeVisible();

    // The note is mandatory for the audit trail.
    await dialog.getByRole('button', { name: 'Approve payment' }).click();
    await expect(dialog.getByRole('alert').first()).toContainText(/note/i);

    await dialog.getByLabel('Decision note').fill('E2E: customer confirmed the payment on a verified call.');
    await dialog.getByRole('button', { name: 'Approve payment' }).click();

    await expect(dialog).toBeHidden({ timeout: 20_000 });
    await expect(caseStatus).toHaveAttribute('data-status', 'RESOLVED', { timeout: 20_000 });
    await expect(caseStatus).toHaveAttribute('data-resolution', 'APPROVED');
    await expect(page.getByText(/Approved by @/)).toBeVisible();
  });
});
