import { captureStep, captureFailures } from './support/capture.js';
import { test, expect } from '@playwright/test';
import AxeBuilder from './support/axe.js';
import { expectButtonStates } from './support/presentation.js';

captureFailures();

test('T18/T20 preview journey stays local: fund, review, simulate, receive and logout', async ({
  page,
  context,
  baseURL,
}) => {
  const external: string[] = [];
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) {
      external.push(url.origin);
      return route.abort();
    }
    return route.continue();
  });
  await page.goto('/');
  await expect(
    page.getByRole('button', { name: 'Explore as Alice' }),
  ).toBeVisible();
  await captureStep(page, '01-welcome');
  await page.getByRole('button', { name: 'Explore as Alice' }).click();
  await expect(
    page.getByRole('heading', { name: 'Your Wallet, at a Glance.' }),
  ).toBeVisible();
  await captureStep(page, '02-alice-wallet');
  await page.getByLabel('Amount in DEMO_USDC').fill('12.123456');
  await page.getByRole('button', { name: 'Add Synthetic Funds' }).click();
  await expect(
    page.getByRole('heading', { name: 'Test Funding Confirmed' }),
  ).toBeVisible();
  await captureStep(page, '03-funding-confirmed');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByLabel('Amount in DEMO_USDC').fill('2.123456');
  await page.getByRole('button', { name: 'Review Payment' }).click();
  await expect(
    page.getByRole('heading', { name: 'Review the Exact Intent' }),
  ).toBeVisible();
  await expect(
    page.getByText('2.373456 DEMO_USDC', { exact: true }),
  ).toBeVisible();
  await captureStep(page, '04-exact-payment-review');
  await page.getByRole('button', { name: 'Simulate Authorization' }).click();
  await expect(
    page.getByRole('heading', { name: 'Test Payment Confirmed' }),
  ).toBeVisible();
  await captureStep(page, '05-payment-confirmed');
  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(accessibility.violations).toEqual([]);
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await page.screenshot({
    path: 'test-results/preview-desktop.png',
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Sign Out Alice' }).click();
  await page.getByRole('button', { name: 'Explore as Bob' }).click();
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  await expect(page.getByText('alice → bob', { exact: true })).toBeVisible();
  await expectButtonStates(page.getByRole('button', { name: /alice → bob/ }));
  await page.getByRole('button', { name: /alice → bob/ }).click();
  await expect(
    page.getByRole('heading', { name: 'Operation Detail' }),
  ).toBeVisible();
  await captureStep(page, '06-bob-incoming-detail');
  await page
    .getByRole('dialog', { name: 'Operation Detail' })
    .getByRole('button', { name: 'Close', exact: true })
    .click();
  await page.getByRole('button', { name: 'Sign Out Bob' }).click();
  await expect(
    page.getByRole('button', { name: 'Explore as Alice' }),
  ).toBeVisible();
  await captureStep(page, '07-logged-out');
  expect((await page.request.get('/api/wallets')).status()).toBe(401);
  expect(external).toEqual([]);
});

test('T12/T20 keyboard and narrow screen preserve non-success states', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Explore as Alice' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByLabel('Amount in DEMO_USDC').fill('1');
  await page.getByText('Try Other Outcomes', { exact: true }).click();
  await page.getByLabel('Preview outcome').selectOption('blocked');
  await page.getByRole('button', { name: 'Review Payment' }).click();
  await page.getByRole('button', { name: 'Simulate Authorization' }).click();
  await expect(
    page.getByRole('heading', { name: 'Test Payment Blocked' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Test Payment Confirmed' }),
  ).not.toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await captureStep(page, 'blocked-payment-mobile');
  await page.screenshot({
    path: 'test-results/preview-mobile.png',
    fullPage: true,
  });
});
