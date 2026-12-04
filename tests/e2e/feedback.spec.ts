import { test, expect } from '@playwright/test';
import AxeBuilder from './support/axe.js';
import { captureStep, captureFailures } from './support/capture.js';
captureFailures();

test('T20 failures remain in view after a deep action and offer safe modal details without retrying', async ({
  page,
}) => {
  let attempts = 0;
  await page.clock.install();
  await page.goto('/');
  await page.getByRole('button', { name: /Explore as Alice/ }).click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.route('**/api/payments/review', (route) => {
    attempts++;
    return route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 'FIXTURE_ERROR',
        message: 'This synthetic request is unavailable',
        requestId: '22222222-2222-4222-8222-222222222222',
      }),
    });
  });
  await page
    .getByRole('button', { name: 'Review Payment', exact: true })
    .click();
  const error = page.locator('.toast-error');
  await expect(error.getByRole('alert')).toContainText(
    'This synthetic request is unavailable',
  );
  await page.clock.fastForward(11_000);
  await expect(error).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(error).toBeInViewport();
  await expect(error).toHaveCSS('opacity', '1');
  await expect(error.getByText(/Request ID/)).toHaveCount(0);
  await captureStep(page, 'toast-error-at-page-bottom');
  await error.getByRole('button', { name: 'View Details' }).click();
  const details = page.getByRole('dialog', {
    name: 'Action Needs Attention',
  });
  await expect(
    details.getByText('Request ID: 22222222-2222-4222-8222-222222222222'),
  ).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await captureStep(page, 'toast-support-details-modal');
  await page.keyboard.press('Escape');
  await expect(details).not.toBeVisible();
  await expect(
    error.getByRole('button', { name: 'View Details' }),
  ).toBeFocused();
  expect(attempts).toBe(1);
  await error.getByRole('button', { name: 'Dismiss Notification' }).click();
  await expect(error).toHaveCount(0);
  await page.unroute('**/api/payments/review');
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  await page.getByRole('button', { name: 'Refresh Activity' }).click();
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
});

test('T20 mobile modal failures show an accessible toast above the backdrop and preserve the current role', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: /Explore as Alice/ }).click();
  await page.getByRole('button', { name: 'Switch Demo Role' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose a Demo Role' });
  await page.route('**/api/preview/login', (route) => route.abort());
  await picker.getByRole('button', { name: /Explore as Bob/ }).click();
  const error = picker.locator('.toast-error');
  await expect(error).toBeInViewport();
  await expect(error).toHaveCSS('opacity', '1');
  await expect(error.getByRole('alert')).toContainText(
    'The app could not be reached',
  );
  expect(await error.evaluate((el) => el.closest('dialog')?.open)).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await captureStep(page, 'mobile-toast-inside-modal');
  await error.getByRole('button', { name: 'View Details' }).click();
  const details = page.getByRole('dialog', {
    name: 'Action Needs Attention',
  });
  await expect(details).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(details).not.toBeVisible();
  await expect(error).toBeInViewport();
  await expect(error).toHaveCSS('opacity', '1');
  await expect(
    error.getByRole('button', { name: 'View Details' }),
  ).toBeFocused();
  await picker.getByRole('button', { name: 'Close Role Picker' }).click();
  await expect(page.locator('.toast-error')).toBeInViewport();
  await expect(
    page.getByRole('button', { name: 'Sign Out Alice' }),
  ).toBeVisible();
});

test('Routine Role Changes and Refreshes Stay Quiet', async ({ page }) => {
  await page.addInitScript(() => {
    const state = window as unknown as { toastStyleViolations: string[] };
    state.toastStyleViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      if (event.effectiveDirective.startsWith('style-src'))
        state.toastStyleViolations.push(event.effectiveDirective);
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /Explore as Alice/ }).click();
  await expect(
    page.getByRole('button', { name: 'Sign Out Alice' }),
  ).toBeVisible();
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  await page.getByRole('button', { name: 'Refresh Activity' }).click();
  await expect(
    page.getByRole('button', { name: 'Refresh Activity' }),
  ).toBeEnabled();
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { toastStyleViolations: string[] })
          .toastStyleViolations,
    ),
  ).toEqual([]);
});

test('Sonner Success Expires While the Workspace Rerenders', async ({
  page,
}) => {
  // Synthetic clipboard acknowledgment: this test never changes the operator clipboard.
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async () => {} },
    }),
  );
  await page.clock.install();
  await page.goto('/');
  await page.getByRole('button', { name: /Explore as Alice/ }).click();
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await page.getByRole('button', { name: 'Copy Address' }).click();
  const toast = page
    .locator('[data-sonner-toast]')
    .filter({ hasText: 'Address Copied' });
  await expect(toast).toBeVisible();
  await captureStep(page, 'sonner-success-compact');
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  await page.mouse.move(0, 0);
  for (let turn = 0; turn < 5; turn++) {
    await page.getByRole('button', { name: 'Refresh Activity' }).click();
    await expect(
      page.getByRole('button', { name: 'Refresh Activity' }),
    ).toBeEnabled();
    await page.clock.runFor(1_000);
  }
  await page.clock.runFor(500);
  await expect(toast).toHaveCount(0);
});
