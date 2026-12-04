import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from './support/axe.js';
import { captureFailures, captureStep } from './support/capture.js';
captureFailures();

/** Frontend projection fixtures only. No hosted provider, BFF authority or upstream SDK call is exercised here. */
async function fixture(page: Page, signedIn: boolean) {
  const mutations: string[] = [],
    unexpected: string[] = [];
  const csrf = 'fixture-only-csrf-'.repeat(4);
  await page.route('**/api/**', async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    if (req.method() === 'POST') {
      mutations.push(path);
      expect(req.postDataJSON()).toEqual({});
      if (path.startsWith('/api/live/'))
        expect(req.headers()['x-csrf-token']).toBe(csrf);
    }
    let body: unknown;
    if (path === '/api/runtime')
      body = {
        mode: 'sandbox',
        starter: 'sps',
        providers: ['auth0', 'cognito'],
        identity: 'member',
        apiOrigin: 'https://sandbox-api.xkova.com',
        workspaceId: 'a7d873f8-f290-47ea-b193-955656651dc5',
        staffIntegration: 'unavailable-public-contract',
        realSigning: 'not-certified',
      };
    else if (
      path === '/api/live/session' ||
      path === '/api/live/session/refresh'
    )
      body = signedIn
        ? {
            signedIn: true,
            provider: 'auth0',
            accountHolderId: 'ah_fixture_alice',
            expiresAt: '2030-01-01T00:00:00.000Z',
            csrf,
            authority: 'member',
          }
        : { signedIn: false };
    else if (path === '/api/live/catalog') body = { assets: [] };
    else if (path === '/api/live/workspace')
      body = {
        walletStatus: 'ready',
        walletChains: [
          {
            walletId: 'wlt_fixture_alice',
            chainRef: '43113',
            ready: true,
            monitoringStatus: 'ready',
          },
        ],
        actionEnabled: false,
        actionSetup: 'externally_managed',
        verification: { required: false, status: 'not_required', url: null },
        nextCursor: null,
        consentsCurrent: true,
        missingConsents: [],
        balances: [],
        activity: [],
        activeReview: null,
        fundingReference: null,
      };
    else if (path === '/api/live/profile')
      body = {
        accountHolderId: 'ah_fixture_alice',
        state: 'active',
        merchantRole: 'none',
      };
    else if (path === '/api/live/wallets')
      body = {
        wallets: [
          {
            id: 'wlt_fixture_alice',
            address: 'synthetic-wallet-address',
            chainId: '43113',
            state: 'active',
            monitoringStatus: 'ready',
          },
        ],
      };
    else if (path === '/api/live/logout') {
      signedIn = false;
      body = { ok: true };
    } else if (/^\/api\/auth\/(auth0|cognito)\/start$/.test(path))
      body = {
        authorizationUrl: `https://provider.example.test/authorize?provider=${path.split('/')[3]}`,
      };
    else {
      unexpected.push(path);
      return route.abort();
    }
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
  await page.route('https://provider.example.test/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<h1>Synthetic Provider Navigation Fixture</h1><p>No authentication or credentials.</p>',
    }),
  );
  return { mutations, unexpected };
}
async function label(page: Page) {
  await page
    .locator('.preview-banner')
    .evaluate((element) =>
      element.prepend(document.createTextNode('SYNTHETIC FRONTEND FIXTURE. ')),
    );
}

test('T02 member login controls launch only the selected provider without financial requests (frontend fixture)', async ({
  page,
}) => {
  const f = await fixture(page, false);
  for (const provider of ['auth0', 'cognito']) {
    await page.goto('/sandbox.html');
    await expect(page.getByTestId('live-signed-out')).toBeVisible();
    await label(page);
    if (provider === 'auth0')
      await captureStep(page, 'member-interface-signed-out-fixture');
    await page.getByTestId(`live-login-${provider}`).click();
    await expect(page).toHaveURL(
      `https://provider.example.test/authorize?provider=${provider}`,
    );
  }
  expect(f.mutations).toEqual([
    '/api/auth/auth0/start',
    '/api/auth/cognito/start',
  ]);
  expect(f.unexpected).toEqual([]);
});

test('T03 member safe reads, mobile details, explicit refresh and logout preserve boundaries (frontend fixture)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const f = await fixture(page, true);
  await page.goto('/sandbox.html');
  await expect(
    page.getByText('synthetic-wallet-address', { exact: true }),
  ).toBeVisible();
  await label(page);
  await expect(page.locator('.sandbox-guide')).not.toHaveAttribute('open');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page
    .getByRole('button', { name: 'View Session Details', exact: true })
    .click();
  const dialog = page.getByRole('dialog', {
    name: 'Member Session Details',
    exact: true,
  });
  await expect(
    dialog.getByText('ah_fixture_alice', { exact: true }),
  ).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await captureStep(page, 'member-interface-details-mobile-fixture');
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole('button', { name: 'View Session Details', exact: true }),
  ).toBeFocused();
  const refresh = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/live/session/refresh' &&
      response.request().method() === 'POST',
  );
  await page
    .getByRole('button', { name: 'Refresh Session', exact: true })
    .click();
  expect((await refresh).ok()).toBe(true);
  await expect(page.getByTestId('live-signed-in')).toBeVisible();
  await expect(
    page.getByText('synthetic-wallet-address', { exact: true }),
  ).toBeVisible();
  await page.getByTestId('live-logout').click();
  await expect(page.getByTestId('live-signed-out')).toBeVisible();
  await expect(
    page.getByText('synthetic-wallet-address', { exact: true }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() => ({
      local: localStorage.length,
      session: sessionStorage.length,
    })),
  ).toEqual({ local: 0, session: 0 });
  expect(f.mutations).toEqual([
    '/api/live/session/refresh',
    '/api/live/logout',
  ]);
  expect(f.unexpected).toEqual([]);
  await captureStep(page, 'member-interface-logout-fixture');
});

test('T02 unknown runtime fails closed with persistent viewport feedback and no preview fallback', async ({
  page,
}) => {
  const f = await fixture(page, false);
  await page.route('**/api/runtime', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 'FIXTURE_ERROR',
        message: 'Synthetic runtime unavailable',
        requestId: '22222222-2222-4222-8222-222222222222',
      }),
    }),
  );
  await page.goto('/sandbox.html');
  await expect(
    page.getByRole('heading', {
      name: 'Configuration Unavailable',
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByRole('alert')).toContainText(
    'Synthetic runtime unavailable',
  );
  await expect(page.getByRole('button', { name: /Explore as/ })).toHaveCount(0);
  await expect(page.getByTestId('live-login-auth0')).toHaveCount(0);
  expect(f.mutations).toEqual([]);
});

/** Check rendered foreground against its actual opaque ancestor surface, including interaction states. */
test('T20 sandbox sidebar disclosure stays readable on its dark surface with pointer and keyboard controls', async ({
  page,
}) => {
  await fixture(page, false);
  await page.goto('/sandbox.html');
  await expect(page.getByTestId('live-signed-out')).toBeVisible();
  await label(page);
  const summary = page.locator('.sandbox-guide > summary');
  async function contrast() {
    return summary.evaluate((element) => {
      const rgb = (value: string) =>
        value
          .match(/[\d.]+/g)!
          .slice(0, 3)
          .map(Number);
      const luminance = (values: number[]) =>
        values
          .map((value) => {
            const channel = value / 255;
            return channel <= 0.04045
              ? channel / 12.92
              : ((channel + 0.055) / 1.055) ** 2.4;
          })
          .reduce(
            (sum, value, index) =>
              sum + value * [0.2126, 0.7152, 0.0722][index]!,
            0,
          );
      let surface: Element | null = element;
      while (
        surface &&
        getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)'
      )
        surface = surface.parentElement;
      const fg = luminance(rgb(getComputedStyle(element).color));
      const bg = luminance(
        rgb(getComputedStyle(surface ?? document.body).backgroundColor),
      );
      return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    });
  }
  expect(await contrast()).toBeGreaterThanOrEqual(4.5);
  await summary.hover();
  expect(await contrast()).toBeGreaterThanOrEqual(4.5);
  await page.mouse.down();
  expect(await contrast()).toBeGreaterThanOrEqual(4.5);
  await page.mouse.up();
  await summary.focus();
  await page.keyboard.press('Space');
  await expect(summary).toBeFocused();
  await expect(summary).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Space');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await captureStep(page, 'member-interface-sidebar-contrast-fixture');
});
