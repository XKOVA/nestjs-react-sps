import { captureFailures } from './support/capture.js';
import { test, expect } from '@playwright/test';
import AxeBuilder from './support/axe.js';

captureFailures();

test('T20 guided payment review validates decimal input and demo-role switching closes another member’s review', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Explore as Alice/ }).click();
  await page
    .locator('#journey')
    .getByRole('button', { name: 'Review a Payment' })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Create a Payment Review' }),
  ).toBeFocused();
  await page
    .getByLabel('Amount in DEMO_USDC', { exact: true })
    .fill('0.0000001');
  await page.getByLabel('Recipient', { exact: true }).click();
  await expect(
    page.getByText('Use at most 6 decimal places for this asset.'),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Review Payment', exact: true }),
  ).toBeDisabled();
  await page
    .getByLabel('Amount in DEMO_USDC', { exact: true })
    .fill('1.123456');
  await page
    .getByRole('button', { name: 'Review Payment', exact: true })
    .click();
  await expect(
    page.getByText('1.373456 DEMO_USDC', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Switch Demo Role' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose a Demo Role' });
  await expect(picker).toBeVisible();
  await picker.getByRole('button', { name: /Explore as Bob/ }).click();
  await expect(picker).not.toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Sign Out Bob' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Review the Exact Intent' }),
  ).not.toBeVisible();
  await expect(page.locator('#workspace-start h1')).toBeFocused();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('T20 receive copy action gives feedback and role-picker Escape restores focus', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          (window as Window & { copiedPreview?: string }).copiedPreview = text;
        },
      },
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /Explore as Alice/ }).click();
  await page.getByRole('button', { name: 'Receive', exact: true }).click();
  await page.getByRole('button', { name: 'Copy Address', exact: true }).click();
  await expect(page.locator('.copy-address .copy-feedback')).toHaveText(
    'Preview address copied.',
  );
  expect(
    await page.evaluate(
      () => (window as Window & { copiedPreview?: string }).copiedPreview,
    ),
  ).toBe('preview:alice:wallet');
  await page.getByRole('button', { name: 'Switch Demo Role' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Switch Demo Role' }),
  ).toBeFocused();
  await page.route('**/api/preview/login', (route) => route.abort());
  await page.getByRole('button', { name: 'Switch Demo Role' }).click();
  const picker = page.getByRole('dialog', { name: 'Choose a Demo Role' });
  await picker.getByRole('button', { name: /Explore as Bob/ }).click();
  await expect(picker.locator('.field-error[role="alert"]')).toContainText(
    'The role change could not be verified',
  );
  await expect(picker).toBeVisible();
  await picker.getByRole('button', { name: 'Close Role Picker' }).click();
  await expect(
    page.getByRole('button', { name: 'Sign Out Alice' }),
  ).toBeVisible();
});
