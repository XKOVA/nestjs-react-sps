import type { MemberProviderId } from '@starter/contracts';
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
} from 'node:crypto';
import { expect } from 'vitest';
import type { SandboxSettings } from '../../apps/api/src/sandbox/config.js';

/** Versioned synthetic IdP/customer-API double. No network fallback or real provider identity is permitted. */
export function oidcUpstream(
  databaseUrl: string,
  providerIds: MemberProviderId[] = ['auth0', 'cognito'],
) {
  const workspaceId = randomUUID(),
    tenantId = randomUUID();
  const settings: SandboxSettings = {
    origin: 'https://localhost:5443',
    starter: `test-${randomUUID()}`,
    databaseUrl,
    encryptionKey: randomBytes(32),
    csrfSecret: randomBytes(32),
    apiUrl: 'https://sandbox-api.xkova.com',
    workspaceId,
    providers: providerIds.map((id, index) => ({
      id,
      issuer: `https://${id}.example.test/`,
      providerNamespace: `oidc:https://${id}.example.test/`,
      clientId: `fixture-${id}`,
      clientSecret: `fixture-only-${id}-secret`,
      jwksUri: `https://${id}.example.test/jwks`,
      applicationId: randomUUID(),
      publishableKey: `xkova_pk_sandbox_${String(index).repeat(24)}`,
      apiKey: `xkv_test_fixture_${id}`,
      applicationConfigVersion: 3,
    })),
  };
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = {
    ...keys.publicKey.export({ format: 'jwk' }),
    kid: 'fixture-key',
    alg: 'RS256',
    use: 'sig',
  };
  const holders = new Map(
    settings.providers.map((provider) => [provider.id, randomUUID()]),
  );
  const walletIds = new Map(
    settings.providers.map((provider) => [provider.id, randomUUID()]),
  );
  const subjectHolders = new Map<string, string>();
  function holderFor(provider: string, subject: string) {
    if (subject === 'same-subject')
      return holders.get(provider as MemberProviderId)!;
    const key = `${provider}:${subject}`;
    if (!subjectHolders.has(key)) subjectHolders.set(key, randomUUID());
    return subjectHolders.get(key)!;
  }
  const sessions = new Map<
    string,
    {
      holder: string;
      subject: string;
      provider: string;
      revoked: boolean;
      /** Provider-proof bound (customer OIDC): refresh never moves it, and the session ends there. */
      endsAt?: number;
    }
  >();
  const codes = new Map<
    string,
    {
      nonce: string;
      challenge: string;
      provider: string;
      subject: string;
      redirectUri: string;
      fresh: boolean;
    }
  >();
  const attempts = new Map<string, string>();
  const controls = {
    enrollmentUnavailable: false,
    enrollmentCreated: true,
    providerResponseLost: false,
    wrongWalletOwner: false,
    wrongWorkspace: false,
    proofNonceWrong: false,
    requireActionPasskey: false,
    wrongSessionHolder: false,
    subject: 'same-subject',
    paymentResponseLost: false,
    missingPaymentStatus: 404,
    walletBalance: null as string | null,
    fundingResponseLost: false,
    catalogChainRef: '43113',
    walletChainRef: undefined as string | undefined,
    /**
     * Adds a second member wallet on another chain whose monitoring is catching up, so the aggregate
     * readiness reads `provisioning` while the asset chain's own entry stays ready (per-chain readiness).
     */
    laggingOtherChain: false,
    actionCompletionUnavailable: false,
    wrongActionSubject: false,
    feeChanged: false,
    missingFeeScheduleOn: undefined as
      '/payments/quote' | '/payments/simulate' | '/payments' | undefined,
    insufficientFunds: false,
    padCanonicalPaymentAmount: false,
    uncertifiedAsset: false,
    loginRedirectOnly: null as MemberProviderId | null,
    /** Delays the XKOVA session status endpoint to model a slow upstream validation. */
    sessionDelayMs: 0,
    /** Makes the member balance read fail with this platform error. */
    balanceFailure: undefined as
      { status: number; code: string; retryAfter?: string } | undefined,
    /**
     * Models the platform's customer-OIDC bound: a new session ends this many ms after the proof exchange,
     * refresh returns 200 without moving it (expires_in floors to 0 in the final second), and after it every
     * session, refresh and resource call is 401 member_auth_session_revoked.
     */
    sessionLifetimeMs: undefined as number | undefined,
    /** Forces the refresh responses' expires_in (0 models the final second before the proof bound). */
    refreshExpiresIn: undefined as number | undefined,
    /** Makes refresh fail with this upstream error. */
    refreshFailure: undefined as { status: number; code: string } | undefined,
    /** Delays the balance read, to let a browser abandon the request first. */
    balanceDelayMs: 0,
  };
  const observed = {
    providerExchanges: 0,
    enrollments: [] as string[],
    proofExchanges: [] as string[],
    provisioningKeys: [] as string[],
    refreshes: 0,
    logouts: [] as string[],
    paymentKeys: [] as string[],
    fundingKeys: [] as string[],
    fundingChains: [] as unknown[],
    actionCompletions: 0,
    actionStarts: 0,
    sessionChecks: 0,
  };
  const assetId = randomUUID(),
    chainId = randomUUID();
  const payments = new Map<string, Record<string, unknown>>();
  const fundings = new Map<string, Record<string, unknown>>();
  const actionTokens = new Set<string>();
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  function material(id: string, rotation = 0) {
    const session = sessions.get(id)!;
    return {
      session_id: id,
      // The platform rotates the refresh credential on every refresh; the exchange value stays stable.
      refresh_token: `fixture-refresh-${id}${rotation ? `-${rotation}` : ''}`,
      expires_in:
        session.endsAt === undefined
          ? 3600
          : Math.max(0, Math.floor((session.endsAt - Date.now()) / 1000)),
      member: {
        account_holder_id: controls.wrongSessionHolder
          ? randomUUID()
          : session.holder,
        provider_subject: session.subject,
      },
    };
  }
  const fetchImpl: typeof fetch = async (input, options) => {
    const url = new URL(String(input));
    const provider = settings.providers.find(
      (item) => new URL(item.issuer).origin === url.origin,
    );
    if (provider) {
      if (url.pathname.endsWith('/.well-known/openid-configuration'))
        return Response.json({
          issuer: provider.issuer,
          authorization_endpoint: `${provider.issuer}authorize`,
          token_endpoint: `${provider.issuer}token`,
          jwks_uri: provider.jwksUri,
          response_types_supported: ['code'],
          id_token_signing_alg_values_supported: ['RS256'],
          subject_types_supported: ['public'],
          token_endpoint_auth_methods_supported: ['client_secret_post'],
        });
      if (url.pathname === '/jwks') return Response.json({ keys: [jwk] });
      if (url.pathname === '/token') {
        observed.providerExchanges++;
        const body = new URLSearchParams(String(options?.body));
        const code = codes.get(body.get('code') ?? '');
        if (!code)
          return Response.json({ error: 'invalid_grant' }, { status: 400 });
        expect(code.provider).toBe(provider.id);
        expect(body.get('client_secret')).toBe(provider.clientSecret);
        expect(body.get('redirect_uri')).toBe(code.redirectUri);
        expect(
          createHash('sha256')
            .update(body.get('code_verifier') ?? '')
            .digest('base64url'),
        ).toBe(code.challenge);
        codes.delete(body.get('code')!);
        if (controls.providerResponseLost)
          throw new TypeError(
            'Controlled provider response loss after code consumption',
          );
        const now = Math.floor(Date.now() / 1000);
        const data = `${encode({ alg: 'RS256', kid: jwk.kid })}.${encode({ iss: provider.issuer, aud: provider.clientId, sub: controls.wrongActionSubject && code.fresh ? 'another-subject' : code.subject, nonce: controls.proofNonceWrong ? 'wrong-nonce' : code.nonce, iat: now, auth_time: now, exp: now + 300, token_use: 'id' })}`;
        return Response.json({
          access_token: 'fixture-access-only',
          token_type: 'Bearer',
          expires_in: 300,
          id_token: `${data}.${sign('RSA-SHA256', Buffer.from(data), keys.privateKey).toString('base64url')}`,
        });
      }
      throw new Error('Unexpected synthetic provider request');
    }
    if (url.origin !== settings.apiUrl)
      throw new Error('Unexpected upstream origin; no network fallback');
    const headers = new Headers(options?.headers);
    const path = url.pathname.replace(/^\/v1/, '');
    if (
      settings.webhookObserverApiKey &&
      headers.get('authorization') ===
        `Bearer ${settings.webhookObserverApiKey}`
    ) {
      expect(options?.method ?? 'GET').toBe('GET');
      if (path === `/workspaces/${workspaceId}`)
        return Response.json({
          id: workspaceId,
          tenant_id: tenantId,
          type: 'sandbox',
        });
      if (path.startsWith('/payments/')) {
        const payment = [...payments.values()].find(
          (payment) => payment.id === path.split('/')[2],
        );
        if (payment) return Response.json(payment);
      }
      throw new Error('Unexpected read-only webhook observer request');
    }
    if (path === '/tenant') return Response.json({ id: tenantId });
    if (path === '/tenant/member-auth/applications')
      return Response.json({
        data: settings.providers.map((p) => ({
          id: p.applicationId,
          workspace_id: controls.wrongWorkspace ? randomUUID() : workspaceId,
          status: 'active',
          provider_kind: 'oidc',
          publishable_key: p.publishableKey,
          issuer: p.issuer,
          provider_namespace: p.providerNamespace,
          audience: p.clientId,
          jwks_uri: p.jwksUri,
          config_version: p.applicationConfigVersion,
          proof_binding_mode: 'authorization_nonce',
          allowed_jwt_algorithms: ['RS256'],
        })),
      });
    if (path.endsWith('/allowed-origins'))
      return Response.json({ data: [{ origin: settings.origin }] });
    if (path.endsWith('/redirect-urls'))
      return Response.json({
        data: settings.providers.flatMap((p) =>
          (controls.loginRedirectOnly === p.id
            ? ['auth']
            : ['auth', 'actions']
          ).map((kind) => ({
            url: `${settings.origin}/api/${kind}/${p.id}/callback`,
            purpose: 'authorization_result',
          })),
        ),
      });
    if (path === '/chains/available')
      return Response.json({
        data: [
          {
            id: chainId,
            kind: 'evm',
            chain_ref: controls.catalogChainRef,
            name: 'Fixture Fuji',
            status: 'active',
            is_testnet: true,
            native_symbol: 'AVAX',
          },
        ],
      });
    if (path === '/workspace-tokens')
      return Response.json({
        data: [
          {
            token_deployment_id: assetId,
            token_symbol: 'dUSDC',
            token_name: 'Demo USD',
            token_issuer: 'XKOVA',
            asset_kind: 'xkova_demo',
            contract_ref: '0x' + '3'.repeat(40),
            decimals: 6,
            chain_id: chainId,
            chain_ref: controls.catalogChainRef,
            source: 'external',
            asset_standard: 'fungible',
            rails_eligible: true,
            sandbox_ramp_available: true,
            sandbox_faucet_contract_ref: null,
            permit_strategy: 'eip2612',
            certification: {
              direct_send: controls.uncertifiedAsset
                ? 'uncertified'
                : 'certified',
              escrow: 'certified',
            },
          },
        ],
      });
    const selected = settings.providers.find(
      (p) => p.publishableKey === headers.get('x-xkova-publishable-key'),
    );
    const body = options?.body ? JSON.parse(String(options.body)) : {};
    if (path === '/member-auth/proof/challenges') {
      expect(body.origin).toBe(settings.origin);
      return Response.json({
        nonce: randomBytes(32).toString('base64url'),
        expires_at: new Date(Date.now() + 300_000).toISOString(),
      });
    }
    if (path === '/member-auth/enrollments') {
      observed.enrollments.push(headers.get('idempotency-key')!);
      if (controls.enrollmentUnavailable)
        throw new TypeError('Controlled enrollment transport loss');
      expect(body.external_sub).toBe(controls.subject);
      expect(body.application_config_version).toBe(
        selected!.applicationConfigVersion,
      );
      return Response.json({
        application_id: selected!.applicationId,
        publishable_key: selected!.publishableKey,
        application_config_version: selected!.applicationConfigVersion,
        provider_namespace: `oidc:${selected!.issuer}`,
        account_holder_id: holderFor(selected!.id, body.external_sub),
        created: controls.enrollmentCreated,
      });
    }
    if (path === '/member-auth/proof/exchange') {
      observed.proofExchanges.push(body.attempt_id);
      const claims = JSON.parse(
        Buffer.from(body.proof_token.split('.')[1], 'base64url').toString(),
      );
      expect(claims.iss).toBe(selected!.issuer);
      const id = attempts.get(body.attempt_id) ?? randomUUID();
      attempts.set(body.attempt_id, id);
      sessions.set(id, {
        holder: holderFor(selected!.id, claims.sub),
        provider: selected!.id,
        subject: `oidc:${selected!.issuer}:${claims.sub}`,
        revoked: false,
        ...(sessions.get(id)?.endsAt !== undefined
          ? { endsAt: sessions.get(id)!.endsAt }
          : controls.sessionLifetimeMs !== undefined
            ? { endsAt: Date.now() + controls.sessionLifetimeMs }
            : {}),
      });
      return Response.json(material(id));
    }
    const ended = (session?: { endsAt?: number }) =>
      session?.endsAt !== undefined && session.endsAt <= Date.now();
    if (path === '/member-auth/refresh') {
      observed.refreshes++;
      const prefix = 'fixture-refresh-';
      const id = body.refresh_token.slice(prefix.length, prefix.length + 36);
      if (sessions.get(id)?.revoked || ended(sessions.get(id)))
        return Response.json(
          {
            code: 'member_auth_session_revoked',
            message: 'Fixture revoked',
            correlation_id: randomUUID(),
          },
          { status: 401 },
        );
      if (controls.refreshFailure)
        return Response.json(
          {
            code: controls.refreshFailure.code,
            message: 'session expired',
            correlation_id: randomUUID(),
          },
          { status: controls.refreshFailure.status },
        );
      const refreshed = material(id, observed.refreshes);
      return Response.json(
        controls.refreshExpiresIn === undefined
          ? refreshed
          : { ...refreshed, expires_in: controls.refreshExpiresIn },
      );
    }
    if (
      !headers.has('x-member-session-id') &&
      path.startsWith('/payments/') &&
      settings.providers.some(
        (provider) =>
          headers.get('authorization') === `Bearer ${provider.apiKey}`,
      )
    ) {
      const payment = [...payments.values()].find(
        (payment) => payment.id === path.split('/')[2],
      );
      if (payment) return Response.json(payment);
    }
    const sessionId = headers.get('x-member-session-id')!;
    const session = sessions.get(sessionId);
    if (!session || session.revoked || ended(session))
      return Response.json(
        {
          code: 'member_auth_session_revoked',
          message: 'Fixture revoked',
          correlation_id: randomUUID(),
        },
        { status: 401 },
      );
    if (path === '/member-auth/session') observed.sessionChecks++;
    if (path === '/member-auth/session' && controls.sessionDelayMs)
      await new Promise((resolve) =>
        setTimeout(resolve, controls.sessionDelayMs),
      );
    if (path === '/member-auth/session')
      return Response.json({
        session_id: sessionId,
        account_holder_id: session.holder,
        provider_subject: session.subject,
        expires_at: new Date(
          session.endsAt ?? Date.now() + 3600_000,
        ).toISOString(),
        action_readiness: {
          authorization_method: 'external_oidc',
          setup_status: 'externally_managed',
          action_authorization_enabled: true,
          requires_fresh_proof: true,
          provider_status: 'not_checked',
        },
      });
    if (path === '/member-auth/sign-out') {
      session.revoked = true;
      observed.logouts.push(sessionId);
      return new Response(null, { status: 204 });
    }
    if (path === '/account-holders/self')
      return Response.json({
        id: session.holder,
        state: 'active',
        merchant_role_state: 'none',
      });
    const wallet = {
      id: walletIds.get(session.provider as MemberProviderId),
      account_holder_id: controls.wrongWalletOwner
        ? randomUUID()
        : session.holder,
      address: '0x' + '1'.repeat(40),
      chain: {
        kind: 'evm',
        ref: controls.walletChainRef ?? controls.catalogChainRef,
        chain_id: 43113,
        name: 'Fixture Fuji',
        is_testnet: true,
      },
      chain_id: '1337',
      state: 'active',
      monitoring_status: 'ready',
    };
    if (path === '/account-holders/self/wallets')
      return Response.json({ data: [wallet] });
    if (path === '/account-holders/self/wallet-readiness') {
      const lagging = controls.laggingOtherChain
        ? [
            {
              ...wallet,
              id: randomUUID(),
              chain: { ...wallet.chain, ref: '84532', name: 'Fixture Base' },
              monitoring_status: 'catching_up',
            },
          ]
        : [];
      const all = [wallet, ...lagging];
      return Response.json({
        status: lagging.length ? 'provisioning' : 'ready',
        wallets: all,
        chains: all.map((item) => ({
          wallet_id: item.id,
          chain: item.chain,
          ready: item.state === 'active' && item.monitoring_status === 'ready',
          monitoring_status: item.monitoring_status,
        })),
      });
    }
    if (path === '/account-holders/self/wallet-provision') {
      observed.provisioningKeys.push(headers.get('idempotency-key')!);
      return Response.json({ status: 'processing' });
    }
    if (path === '/account-holders/self/balance' && controls.balanceDelayMs)
      await new Promise((resolve) =>
        setTimeout(resolve, controls.balanceDelayMs),
      );
    if (path === '/account-holders/self/balance' && controls.balanceFailure) {
      const failure = controls.balanceFailure;
      return Response.json(
        {
          code: failure.code,
          message: 'Synthetic upstream private detail',
          correlation_id: randomUUID(),
        },
        {
          status: failure.status,
          headers: failure.retryAfter
            ? { 'Retry-After': failure.retryAfter }
            : {},
        },
      );
    }
    if (path === '/account-holders/self/balance')
      return Response.json({
        balances:
          controls.walletBalance === null
            ? []
            : [
                {
                  wallet_id: wallet.id,
                  wallet_address: wallet.address,
                  chain_id: 43113,
                  token_address: '0x' + '2'.repeat(40),
                  token_standard: 'external_erc20',
                  token_id: null,
                  token_symbol: 'dUSDC',
                  decimals: 6,
                  balance: controls.walletBalance,
                  last_updated_block: '10',
                },
              ],
        data_freshness: [],
      });
    if (path === '/account-holders/self/transactions')
      return Response.json({ data: [], next_cursor: null, has_more: false });
    if (path === '/account-holders/self/verification')
      return Response.json({
        required: false,
        status: 'not_required',
        verification_url: null,
      });
    if (path === '/account-holders/self/consents')
      return Response.json({
        account_holder_id: session.holder,
        current_policies: [],
        accepted: [],
        missing_consents: [],
        consents_current: true,
        first_use_completed: true,
      });
    if (path === '/account-holders/self/sandbox-banking-context')
      return Response.json({
        account_holder_id: session.holder,
        savings_bank_account_id: 'fixture-savings',
        checking_bank_account_id: 'fixture-checking',
        pool_bank_account_id: 'fixture-pool',
        settlement_bank_account_id: 'fixture-settlement',
        destination_account: {},
      });
    if (
      (path === '/payments/quote' || path === '/payments/simulate') &&
      Object.hasOwn(body, 'display_type')
    )
      return Response.json({ code: 'validation_error' }, { status: 400 });
    if (options?.method === 'POST' && path === controls.missingFeeScheduleOn)
      return Response.json(
        {
          code: 'conflict_state',
          message: 'Synthetic pricing conflict',
          details: { reason: 'no_committed_fee_schedule' },
          correlation_id: randomUUID(),
        },
        { status: 409 },
      );
    if (path === '/payments/quote')
      return Response.json({
        gross_amount: body.gross_amount,
        net_amount: '0.90',
        compliance_decision: 'allow',
        within_limits: true,
      });
    if (path === '/payments/simulate')
      return Response.json({
        would_succeed: !controls.insufficientFunds,
        balance_sufficient: !controls.insufficientFunds,
        allowance_sufficient: true,
        revert_reason: null,
        gas_estimate: '1',
        fees: {
          gross_amount: body.gross_amount,
          net_amount: '0.90',
          total_fee_amount: '0.10',
        },
      });
    if (path === '/payments' && options?.method === 'POST') {
      const key = headers.get('idempotency-key')!;
      observed.paymentKeys.push(key);
      let payment = payments.get(key);
      if (!payment) {
        payment = {
          ...body,
          id: randomUUID(),
          tenant_id: randomUUID(),
          chain: {
            kind: 'evm',
            ref: controls.catalogChainRef,
            chain_id: 43113,
          },
          from_account_holder_id: session.holder,
          to_account_holder_id: null,
          status: 'pending_sign',
          status_canonical: 'pending',
          gross_amount: controls.padCanonicalPaymentAmount
            ? String(body.gross_amount).split('.')[0] +
              '.' +
              (String(body.gross_amount).split('.')[1] ?? '').padEnd(18, '0')
            : body.gross_amount,
          net_amount: '0.90',
          fee_snapshot: [{ computed_amount: '0.10' }],
          token_symbol: 'dUSDC',
          tx_ref: null,
          failure_reason_code: null,
          failure_reason_detail: null,
        };
        payments.set(key, payment!);
      }
      if (controls.paymentResponseLost)
        throw new TypeError(
          'Controlled payment response loss after acceptance',
        );
      return Response.json(payment, { status: 202 });
    }
    if (
      path.startsWith('/payments/') ||
      path.startsWith('/account-holders/self/payments/')
    ) {
      const id = path.startsWith('/account-holders/')
          ? path.split('/')[4]
          : path.split('/')[2],
        payment = [...payments.values()].find((payment) => payment.id === id);
      if (!payment)
        return Response.json(
          {
            code: 'fixture_payment_error',
            message: 'Fixture missing',
            correlation_id: randomUUID(),
          },
          { status: controls.missingPaymentStatus },
        );
      if (path.endsWith('/recovery'))
        return Response.json({
          payment,
          state:
            payment.status === 'cancelled' ? 'cancelled' : 'awaiting_approval',
          can_continue: payment.status === 'pending_sign',
          can_cancel: payment.status === 'pending_sign',
        });
      if (path.endsWith('/cancel')) {
        payment.status = 'cancelled';
        return Response.json({
          payment,
          state: 'cancelled',
          can_continue: false,
          can_cancel: false,
        });
      }
      return Response.json(
        controls.feeChanged
          ? {
              ...payment,
              net_amount: '0.80',
              fee_snapshot: [{ computed_amount: '0.20' }],
            }
          : payment,
      );
    }
    if (path === '/funding-requests' && options?.method === 'POST') {
      const key = headers.get('idempotency-key')!;
      observed.fundingKeys.push(key);
      observed.fundingChains.push(body.chain);
      const funding = fundings.get(key) ?? {
        id: randomUUID(),
        workspace_id: workspaceId,
        account_holder_id: session.holder,
        state: 'settled',
        amount: body.fiat_amount,
        quote_partner_fee_fiat: '0',
        quote_stablecoin_amount: body.fiat_amount,
        failure_reason_code: null,
        failure_reason_detail: null,
        transaction_hash: `0x${'d'.repeat(64)}`,
      };
      fundings.set(key, funding);
      if (controls.fundingResponseLost)
        throw new TypeError(
          'Controlled funding response loss after acceptance',
        );
      return Response.json(funding, { status: 202 });
    }
    if (path.startsWith('/funding-requests/'))
      return Response.json(
        [...fundings.values()].find((item) => item.id === path.split('/')[2]),
      );
    if (path === '/member-actions') {
      observed.actionStarts++;
      const actionToken = randomUUID();
      actionTokens.add(actionToken);
      return Response.json({
        authorization_method: 'external_oidc',
        action_token: actionToken,
        nonce: randomBytes(32).toString('base64url'),
        issuer: selected!.issuer,
        audience: selected!.clientId,
        max_auth_age_seconds: 60,
        required_acr_values: [],
        required_amr_values: controls.requireActionPasskey ? ['phr'] : [],
        expires_at: new Date(Date.now() + 300000).toISOString(),
      });
    }
    if (path === '/member-actions/external/complete') {
      observed.actionCompletions++;
      if (controls.actionCompletionUnavailable)
        throw new TypeError('Controlled action completion outage');
      expect(actionTokens.has(body.action_token)).toBe(true);
      return Response.json({
        signing_exchange_code: randomBytes(32).toString('base64url'),
        signing_url: 'https://signing.example.test/sign',
        expires_at: new Date(Date.now() + 60000).toISOString(),
      });
    }
    throw new Error('Unexpected customer API operation in controlled test');
  };
  return {
    settings,
    tenantId,
    fetchImpl,
    controls,
    observed,
    holders,
    walletIds,
    assetId,
    payments,
    fundings,
    /** Produces only a synthetic authorization code; the actual BFF must perform genuine PKCE/JWT checks. */
    callback(authorizationUrl: string) {
      const url = new URL(authorizationUrl),
        code = randomUUID();
      const p = settings.providers.find(
        (item) => new URL(item.issuer).origin === url.origin,
      )!;
      codes.set(code, {
        nonce: url.searchParams.get('nonce')!,
        challenge: url.searchParams.get('code_challenge')!,
        provider: p.id,
        subject: controls.subject,
        redirectUri: url.searchParams.get('redirect_uri')!,
        fresh: url.searchParams.get('prompt') === 'login',
      });
      return `${new URL(url.searchParams.get('redirect_uri')!).pathname}?state=${url.searchParams.get('state')}&code=${code}`;
    },
  };
}
