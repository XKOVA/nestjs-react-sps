import { test, expect } from '@playwright/test';
import { captureFailures, captureStep } from './support/capture.js';
import { tourDriver, verifyTourControls } from './support/tour.js';
captureFailures();

test('T20 TourKit is opt-in, keyboard/mobile accessible and reports missing targets without mutations', async ({
  page,
}) => verifyTourControls(page));
test('T20 TourKit follows funding, exact payment review, authorization and the recipient detail', async ({
  page,
  context,
  baseURL,
}) => {
  const external: string[] = [];
  await context.route('**/*', (route) => {
    if (new URL(route.request().url()).origin !== baseURL) {
      external.push('external request');
      return route.abort();
    }
    return route.continue();
  });
  const tour = tourDriver(page);
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Start Guided Tour', exact: true })
    .click();
  await tour.study(/^welcome$/, 'tour-welcome');
  await page.getByRole('button', { name: /Explore as Alice/ }).click();
  await tour.study(/:fund-wallet$/, 'tour-funding');
  await page.getByLabel('Amount in DEMO_USDC').fill('100');
  await page.getByRole('button', { name: 'Add Synthetic Funds' }).click();
  await tour.study(/:open-send:Overview$/, 'tour-receive');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await tour.study(/:payment-form$/, 'tour-payment-form');
  await page.getByLabel('Amount in DEMO_USDC').fill('2.123456');
  await page
    .getByRole('button', { name: 'Review Payment', exact: true })
    .click();
  await tour.study(/:review:/, 'tour-frozen-review');
  await page.getByRole('button', { name: 'Simulate Authorization' }).click();
  await tour.study(/:recipient:/, 'tour-recipient-handoff');
  await page
    .locator('#journey')
    .getByRole('button', { name: 'Continue as Bob' })
    .click();
  await tour.study(/:incoming$/, 'tour-recipient-activity');
  await page.locator('.activity-row').first().click();
  await tour.study(/:detail:/, 'tour-operation-detail', true);
  const detail = page.getByRole('dialog', {
    name: 'Operation Detail',
    exact: true,
  });
  await expect(
    detail.getByRole('button', { name: 'Close', exact: true }),
  ).toBeFocused();
  await detail.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByLabel('Amount in DEMO_USDC').fill('1.25');
  await page
    .getByRole('button', { name: 'Review Payment', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Start Guided Tour', exact: true })
    .click();
  await tour.study(/:review:/, 'tour-restarted-current-review');
  await expect(
    page.getByRole('button', { name: 'Simulate Authorization' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'End Tour', exact: true }).click();
  await page.getByRole('button', { name: 'Sign Out Bob' }).click();
  expect((await page.request.get('/api/wallets')).status()).toBe(401);
  await captureStep(page, 'tour-logged-out');
  expect(external).toEqual([]);
});
