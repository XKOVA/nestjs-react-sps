import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from './support/axe.js';
import { captureFailures, captureStep } from './support/capture.js';
captureFailures();
/** Safe UI-only projections. The separate PostgreSQL tests exercise actual SDK calls and signed provider proofs. */
async function productFixture(page: Page) {
  const mutations: string[] = [];
  const assetId = '11111111-1111-4111-8111-111111111111',
    walletId = 'wallet_fixture';
  let review: Record<string, unknown> | undefined,
    payment: Record<string, unknown> | null = null,
    failCreate = true,
    failNextReview = false;
  let funding: Record<string, unknown> | undefined;
  /** Models platform readiness briefly reporting provisioning for an active wallet. */
  const readiness = {
    walletStatus: 'ready',
    otherChainLagging: false,
    reads: 0,
  };
  /**
   * Per-chain entries. The asset chain follows the aggregate unless another chain is the one lagging,
   * which keeps the aggregate at provisioning while the asset chain itself is ready.
   */
  const walletChains = () => [
    {
      walletId,
      chainRef: 'eip155:43113',
      ready: readiness.walletStatus === 'ready' || readiness.otherChainLagging,
      monitoringStatus:
        readiness.walletStatus === 'ready' || readiness.otherChainLagging
          ? 'ready'
          : 'catching_up',
    },
    ...(readiness.otherChainLagging
      ? [
          {
            walletId: 'wallet_other_chain',
            chainRef: 'eip155:84532',
            ready: false,
            monitoringStatus: 'catching_up',
          },
        ]
      : []),
  ];
  /** Fix 2 controls: a lost creation response, a display-only outage and an upstream-ended session. */
  const faults = {
    dropPrepare: false,
    balancesUnavailable: false,
    sessionEnded: false,
    /** The session read itself reports the end (the provider ID token bound passed). */
    sessionReadEnded: false,
  };
  await page.route('**/api/**', async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    if (req.method() === 'POST') {
      mutations.push(path);
      expect(req.headers()['x-csrf-token']).toBe(
        'synthetic-csrf-token-that-grants-no-authority',
      );
    }
    let body: unknown;
    if (path === '/api/runtime')
      body = {
        mode: 'sandbox',
        starter: 'sps',
        providers: ['auth0'],
        identity: 'member',
        apiOrigin: 'https://sandbox-api.xkova.com',
        workspaceId: assetId,
        staffIntegration: 'unavailable-public-contract',
        realSigning: 'not-certified',
      };
    else if (path === '/api/live/session' && faults.sessionReadEnded) {
      faults.sessionReadEnded = false;
      faults.sessionEnded = true;
      return route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'SESSION_ENDED',
          message: 'Your session ended. Sign in again.',
          requestId: 'fixture-session-read-ended',
        }),
      });
    } else if (path === '/api/live/session' && faults.sessionEnded)
      body = { signedIn: false };
    else if (path === '/api/live/workspace' && faults.sessionEnded)
      return route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'SESSION_ENDED',
          message: 'Your session ended. Sign in again.',
          requestId: 'fixture-session-ended',
        }),
      });
    else if (path === '/api/live/session')
      body = {
        signedIn: true,
        provider: 'auth0',
        accountHolderId: 'synthetic-member',
        expiresAt: '2030-01-01T00:00:00.000Z',
        csrf: 'synthetic-csrf-token-that-grants-no-authority',
        authority: 'member',
      };
    else if (path === '/api/live/profile')
      body = {
        accountHolderId: 'synthetic-member',
        state: 'active',
        merchantRole: 'none',
      };
    else if (path === '/api/live/wallets')
      body = {
        wallets: [
          {
            id: walletId,
            address: '0x' + '1'.repeat(40),
            chainId: '43113',
            state: 'active',
            monitoringStatus: 'ready',
          },
        ],
      };
    else if (path === '/api/live/catalog')
      body = {
        assets: [
          {
            id: assetId,
            symbol: 'dUSDC',
            name: 'Synthetic Demo USD',
            chainRef: 'eip155:43113',
            chainId: assetId,
            chainName: 'Synthetic Fuji',
            decimals: 6,
            funding: !!funding,
          },
        ],
      };
    else if (path === '/api/live/readiness') {
      readiness.reads++;
      body = {
        wallet: {
          status: readiness.walletStatus,
          wallets: [
            {
              id: walletId,
              address: '0x' + '1'.repeat(40),
              chainId: '43113',
              state: 'active',
              monitoringStatus: 'ready',
            },
          ],
          chains: walletChains(),
        },
        action: {
          authorization_method: 'external_oidc',
          setup_status: 'externally_managed',
          action_authorization_enabled: true,
        },
      };
    } else if (path === '/api/live/workspace')
      body = {
        walletStatus: readiness.walletStatus,
        walletChains: walletChains(),
        actionEnabled: true,
        actionSetup: 'externally_managed',
        verification: { required: false, status: 'not_required', url: null },
        nextCursor: null,
        consentsCurrent: true,
        missingConsents: [],
        balances: [
          {
            walletId,
            symbol: 'dUSDC',
            tokenStandard: 'external_erc20',
            tokenId: null,
            chainId: 43113,
            balance: '10.00',
            decimals: 6,
          },
        ],
        activity: [],
        activeReview: review?.reference ?? null,
        fundingReference: funding?.reference ?? null,
        ...(faults.balancesUnavailable ? { unavailable: ['balances'] } : {}),
      };
    else if (path === '/api/live/reviews' && req.method() === 'POST') {
      if (failNextReview) {
        failNextReview = false;
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({
            code: 'SYNTHETIC_REVIEW_LOSS',
            message: 'Synthetic review unavailable. Input must stay editable.',
            requestId: 'fixture-review-loss',
          }),
        });
      }
      const input = req.postDataJSON() as {
        reference: string;
        amount: string;
        recipientAddress: string;
        memo: string;
      };
      review = {
        reference: input.reference,
        digest: 'a'.repeat(64),
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
        stage: 'review',
        canPrepare: true,
        recoveryNote: 'Synthetic recovery state only.',
        review: {
          amount: input.amount,
          recipient: input.recipientAddress,
          memo: input.memo,
          asset: assetId,
          wallet: walletId,
          symbol: 'dUSDC',
          network: 'Synthetic Fuji',
          estimated_fee: '0.10',
        },
        payment,
      };
      body = review;
    } else if (path.endsWith('/prepare')) {
      if (failCreate) {
        failCreate = false;
        review = { ...review, stage: 'unknown' };
        return route.fulfill({
          status: 502,
          contentType: 'application/json',
          body: JSON.stringify({
            code: 'SYNTHETIC_LOSS',
            message: 'Synthetic response loss. Recover the saved request.',
            requestId: 'fixture-response-loss',
          }),
        });
      }
      payment = {
        digest: 'b'.repeat(64),
        id: 'payment_fixture',
        status: 'pending_sign',
        canonicalStatus: 'pending',
        amount: '1.00',
        netAmount: '0.90',
        fee: '0.10',
        recipientAddress: '0x' + '2'.repeat(40),
        walletId,
        assetId,
        symbol: 'dUSDC',
        chainRef: 'eip155:43113',
        transactionHash: null,
        failureCode: null,
        failureDetail: null,
        canContinue: true,
        canCancel: true,
        recoveryState: 'awaiting_approval',
      };
      review = { ...review, stage: 'prepared', payment };
      // The creation is accepted, then the connection drops before the response.
      if (faults.dropPrepare) return route.abort('connectionreset');
      body = review;
    } else if (path.endsWith('/authorize')) {
      expect(req.postDataJSON()).toEqual({
        digest: 'a'.repeat(64),
        paymentDigest: 'b'.repeat(64),
      });
      body = {
        authorizationUrl: 'https://provider.example.test/fresh-proof',
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      };
    } else if (path.startsWith('/api/live/reviews/')) body = review;
    else if (path === '/api/live/payments/payment_fixture') body = payment;
    else if (path.startsWith('/api/live/funding/')) body = funding;
    else throw new Error(`Unexpected frontend fixture operation ${path}`);
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
  await page.route('https://provider.example.test/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<h1>Synthetic Fresh Provider Authorization</h1>',
    }),
  );
  return {
    mutations,
    readiness,
    faults,
    /** The next creation succeeds upstream instead of returning the synthetic 502. */
    createSucceeds: () => {
      failCreate = false;
    },
    failReview: () => {
      failNextReview = true;
    },
    retainedFence: () => {
      review = {
        reference: 'A'.repeat(43),
        digest: 'a'.repeat(64),
        expiresAt: '2020-01-01T00:00:00.000Z',
        stage: 'unknown',
        canPrepare: false,
        recoveryNote: 'Synthetic old-session unknown payment remains fenced.',
        review: {
          amount: '1.00',
          recipient: '0x' + '2'.repeat(40),
          memo: 'Retained synthetic work',
          asset: assetId,
          wallet: walletId,
          symbol: 'dUSDC',
          network: 'Synthetic Fuji',
          estimated_fee: '0.10',
        },
        payment: null,
      };
      funding = {
        reference: '22222222-2222-4222-8222-222222222222',
        id: null,
        state: 'unknown',
        amount: '10.00',
        symbol: 'dUSDC',
        fee: null,
        stablecoinAmount: null,
        transactionHash: null,
        failureCode: null,
        canRecover: false,
        recoveryNote: 'Synthetic old-session unknown funding remains fenced.',
      };
    },
  };
}
test('T20 exact review, response-loss recovery, keyboard receipt and explicit fresh provider handoff (synthetic frontend)', async ({
  page,
}) => {
  const fixture = await productFixture(page);
  await page.goto('/sandbox.html');
  await page
    .locator('.preview-banner')
    .evaluate((element) =>
      element.prepend(document.createTextNode('SYNTHETIC FRONTEND FIXTURE. ')),
    );
  await page.getByLabel('Recipient Wallet Address').fill('0x' + '2'.repeat(40));
  await page.getByLabel('Amount (dUSDC)', { exact: true }).fill('1.00');
  await page.getByLabel('Memo (Optional)').fill('Controlled synthetic payment');
  await page
    .getByRole('button', { name: 'Save Exact Review', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Exact Payment Review' }),
  ).toBeVisible();
  await expect(page.getByLabel('Recipient Wallet Address')).toHaveValue(
    '0x' + '2'.repeat(40),
  );
  await expect(page.getByLabel('Recipient Wallet Address')).toBeDisabled();
  await page
    .getByRole('button', { name: 'Edit Before Creation', exact: true })
    .click();
  await page
    .getByLabel('Memo (Optional)')
    .fill('Edited synthetic payment retained after failure');
  fixture.failReview();
  await page
    .getByRole('button', { name: 'Save Exact Review', exact: true })
    .click();
  await expect(page.getByLabel('Memo (Optional)')).toHaveValue(
    'Edited synthetic payment retained after failure',
  );
  await expect(page.getByLabel('Memo (Optional)')).toBeEnabled();
  await expect(
    page.getByRole('heading', { name: 'Exact Payment Review' }),
  ).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Save Exact Review', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Create Reviewed Payment', exact: true })
    .click();
  await expect(
    page.getByRole('button', {
      name: 'Recover Same Payment Creation',
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Edit Before Creation' }),
  ).toHaveCount(0);
  await captureStep(page, 'sps-product-response-loss-synthetic');
  // The fixture host also serves preview at /; restore the sandbox entry with the same saved locator.
  await page.goto(`/sandbox.html${new URL(page.url()).search}`);
  await expect(
    page.getByRole('button', {
      name: 'Recover Same Payment Creation',
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Recover Same Payment Creation', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Authoritative Payment' }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'View Payment Receipt', exact: true })
    .click();
  const dialog = page.getByRole('dialog', {
    name: 'Payment Receipt',
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByText('Unconfirmed payment · awaiting_approval'),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole('button', { name: 'View Payment Receipt', exact: true }),
  ).toBeFocused();
  await page
    .getByRole('button', {
      name: 'Authorize And Sign This Payment',
      exact: true,
    })
    .click();
  await expect(page).toHaveURL('https://provider.example.test/fresh-proof');
  expect(
    fixture.mutations.filter((path) => path.endsWith('/prepare')),
  ).toHaveLength(2);
  expect(
    fixture.mutations.filter((path) => path.endsWith('/authorize')),
  ).toHaveLength(1);
});
test('passkey refusal tells the member how to continue without starting another payment (synthetic frontend)', async ({
  page,
}) => {
  const fixture = await productFixture(page);
  await page.goto('/sandbox.html?action=passkey-required&provider=auth0');
  await expect(page.getByText('Passkey Required To Sign')).toBeVisible();
  await expect(page.getByText(/authorize this same payment/i)).toBeVisible();
  expect(fixture.mutations).toEqual([]);
});

test('T20 narrow reduced-motion tour explains and focuses controls without creating a payment (synthetic frontend)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const fixture = await productFixture(page);
  await page.goto('/sandbox.html');
  await page
    .locator('.preview-banner')
    .evaluate((element) =>
      element.prepend(document.createTextNode('SYNTHETIC FRONTEND FIXTURE. ')),
    );
  await page
    .getByRole('button', { name: 'Start Guided Tour', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Try This Step', exact: true }),
  ).toBeVisible();
  expect(fixture.mutations).toEqual([]);
  await page
    .getByRole('button', { name: 'Try This Step', exact: true })
    .click();
  await expect(page.getByLabel('Recipient Wallet Address')).toBeFocused();
  expect(fixture.mutations).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await captureStep(page, 'sps-product-mobile-synthetic');
});

test('T20 fresh-session unknown financial work stays visible and fenced without any mutation (synthetic frontend)', async ({
  page,
}) => {
  const fixture = await productFixture(page);
  fixture.retainedFence();
  await page.goto('/sandbox.html');
  await page
    .locator('.preview-banner')
    .evaluate((element) =>
      element.prepend(document.createTextNode('SYNTHETIC FRONTEND FIXTURE. ')),
    );
  await expect(
    page.getByRole('button', { name: 'Creation Remains Fenced', exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Funding Remains Fenced', exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByText('Synthetic old-session unknown payment remains fenced.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText(/Synthetic old-session unknown funding remains fenced/),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Start A New Payment', exact: true }),
  ).toHaveCount(0);
  expect(fixture.mutations).toEqual([]);
  await captureStep(page, 'sps-product-fresh-session-fenced-synthetic');
});

test('T20 a lagging other chain keeps the aggregate at provisioning but does not block the ready asset chain (synthetic frontend)', async ({
  page,
}) => {
  const fixture = await productFixture(page);
  fixture.readiness.walletStatus = 'provisioning';
  fixture.readiness.otherChainLagging = true;
  await page.goto('/sandbox.html');
  await page.getByLabel('Recipient Wallet Address').fill('0x' + '2'.repeat(40));
  await page.getByLabel('Amount (dUSDC)', { exact: true }).fill('1.00');
  await expect(page.locator('#sandbox-chain-readiness')).toContainText(
    'wallet: ready',
  );
  await expect(
    page.getByRole('button', { name: 'Save Exact Review', exact: true }),
  ).toBeEnabled();
  expect(fixture.mutations).toEqual([]);
});

test('T20 readiness re-check enables Save Exact Review without a reload once readiness reports ready (synthetic frontend)', async ({
  page,
}) => {
  const fixture = await productFixture(page);
  fixture.readiness.walletStatus = 'provisioning';
  await page.goto('/sandbox.html');
  await page.getByLabel('Recipient Wallet Address').fill('0x' + '2'.repeat(40));
  await page.getByLabel('Amount (dUSDC)', { exact: true }).fill('1.00');
  const save = page.getByRole('button', {
    name: 'Save Exact Review',
    exact: true,
  });
  await expect(save).toBeDisabled();
  const reads = fixture.readiness.reads;
  fixture.readiness.walletStatus = 'ready';
  await expect(save).toBeEnabled({ timeout: 15000 });
  expect(fixture.readiness.reads).toBeGreaterThan(reads);
  expect(fixture.mutations).toEqual([]);
  await save.click();
  await expect(
    page.getByRole('heading', { name: 'Exact Payment Review' }),
  ).toBeVisible();
  expect(fixture.mutations).toEqual(['/api/live/reviews']);
});

async function saveReview(page: Page) {
  await page.goto('/sandbox.html');
  await page.getByLabel('Recipient Wallet Address').fill('0x' + '2'.repeat(40));
  await page.getByLabel('Amount (dUSDC)', { exact: true }).fill('1.00');
  await page
    .getByRole('button', { name: 'Save Exact Review', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Exact Payment Review' }),
  ).toBeVisible();
}

test('T20 dropped payment-creation connection re-reads the review and continues from its real state (synthetic frontend)', async ({
  page,
}) => {
  const fixture = await productFixture(page);
  fixture.createSucceeds();
  await saveReview(page);
  fixture.faults.dropPrepare = true;
  await page
    .getByRole('button', { name: 'Create Reviewed Payment', exact: true })
    .click();
  await expect(
    page.getByRole('button', {
      name: 'Authorize And Sign This Payment',
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText(/The payment creation was recorded/).first(),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Authoritative Payment' }),
  ).toBeVisible();
  // Recovery only re-read state: the creation was sent exactly once.
  expect(
    fixture.mutations.filter((path) => path.endsWith('/prepare')),
  ).toHaveLength(1);
});

test('T20 a balance outage keeps the workspace and the saved review usable (synthetic frontend)', async ({
  page,
}) => {
  const fixture = await productFixture(page);
  fixture.faults.balancesUnavailable = true;
  await page.goto('/sandbox.html');
  await expect(
    page.getByText('Balances are temporarily unavailable', { exact: false }),
  ).toBeVisible();
  await expect(page.getByText(/Wallet: ready/)).toBeVisible();
  await page.getByLabel('Recipient Wallet Address').fill('0x' + '2'.repeat(40));
  await page.getByLabel('Amount (dUSDC)', { exact: true }).fill('1.00');
  await page
    .getByRole('button', { name: 'Save Exact Review', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Exact Payment Review' }),
  ).toBeVisible();
  fixture.faults.balancesUnavailable = false;
  await page
    .getByRole('button', { name: 'Refresh Wallet Status', exact: true })
    .click();
  await expect(
    page.getByText('Balances are temporarily unavailable', { exact: false }),
  ).toHaveCount(0);
  await expect(page.getByText(/10\.00 dUSDC/)).toBeVisible();
});

test('T20 an upstream-ended session returns the member to sign-in instead of an empty wallet (synthetic frontend)', async ({
  page,
}) => {
  const fixture = await productFixture(page);
  await page.goto('/sandbox.html');
  await expect(page.getByTestId('live-signed-in')).toBeVisible();
  // The platform revokes the session while the member is using the page.
  fixture.faults.sessionEnded = true;
  await page
    .getByRole('button', { name: 'Refresh Wallet Status', exact: true })
    .click();
  await expect(page.getByTestId('live-signed-out')).toBeVisible();
  await expect(
    page.getByText('Your session ended. Sign in again.').first(),
  ).toBeVisible();
  await expect(page.locator('#sandbox-product')).toHaveCount(0);
  expect(fixture.mutations).toEqual([]);
});

test('T20 a session read that reports SESSION_ENDED returns the member to provider sign-in (synthetic frontend)', async ({
  page,
}) => {
  const fixture = await productFixture(page);
  // The member reopens the page after the customer-OIDC session reached its provider ID token bound.
  fixture.faults.sessionReadEnded = true;
  await page.goto('/sandbox.html');
  await expect(page.getByTestId('live-signed-out')).toBeVisible();
  await expect(
    page.getByText('Your session ended. Sign in again.').first(),
  ).toBeVisible();
  await expect(page.getByText('Action Needs Attention')).toHaveCount(0);
  expect(fixture.mutations).toEqual([]);
});
