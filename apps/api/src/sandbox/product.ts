import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { z } from 'zod';
import type { Request } from 'express';
import type { Pool } from 'pg';
import { isTerminal, XKOVAApiError, XKOVAClient } from '@xkova/sdk';
import type {
  StoredXKOVAMemberActionIntent,
  XKOVAMemberResources,
} from '@xkova/sdk/member-bff';
import {
  sandboxFundingInputSchema,
  sandboxPaymentInputSchema,
} from '@starter/contracts';
import { HelperStore } from '../persistence/helper-store.js';
import { RecordCipher } from '../persistence/cipher.js';
import {
  formatUnits,
  parseCanonicalUnits,
  parseUnits,
} from '../payments/amount.js';
import { UPSTREAM_TIMEOUT_MS, type SandboxMemberAuth } from './member-auth.js';
import { ownedChainReadiness } from './readiness.js';
import {
  MemberSessionEndedError,
  describeFailure,
  isUpstreamSessionFailure,
} from './errors.js';
import type { SandboxSettings } from './config.js';

type Resolved = Awaited<ReturnType<SandboxMemberAuth['require']>>;
type Payment = Awaited<
  ReturnType<XKOVAMemberResources['payments']['retrieve']>
>;
type Funding = Awaited<
  ReturnType<XKOVAMemberResources['ramps']['createFunding']>
>;
type Index = {
  /** Financial fences are non-authority records and intentionally survive credential/review cleanup. */
  expiresAt: number;
  retainUntil: null;
  activeReview?: string;
  review?: {
    sessionHash: string;
    expiresAt: number;
    digest: string;
    values: Readonly<Record<string, string>>;
    request: Parameters<XKOVAMemberResources['payments']['create']>[0];
    configVersion: number;
    creationIdempotencyKey: string;
  };
  stage?: 'review' | 'creating' | 'prepared' | 'unknown';
  paymentId?: string;
  funding?: {
    reference: string;
    digest: string;
    key: string;
    body: Parameters<XKOVAMemberResources['ramps']['createFunding']>[0];
    input: z.infer<typeof sandboxFundingInputSchema>;
    symbol: string;
    result?: Funding;
    unknown?: boolean;
    creationSessionHash: string;
    createdAt: number;
  };
};
/**
 * Bounds the platform's human-readable payment failure detail for display. The API documents it as text
 * not to parse; structured revert fields stay on the payment's events. Control characters are removed.
 */
export function displayDetail(value: string | null | undefined) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  if (!text) return null;
  return text.length > 500 ? `${text.slice(0, 499)}…` : text;
}
const hash = (value: unknown) =>
  createHash('sha256')
    .update(
      JSON.stringify(value, (_key, item: unknown) =>
        item !== null && typeof item === 'object' && !Array.isArray(item)
          ? Object.fromEntries(
              Object.entries(item).sort(([a], [b]) => a.localeCompare(b)),
            )
          : item,
      ),
    )
    .digest('hex');

/** Real member product composition. All authority comes from the exact server-held session; all mutations retain one identity before the RPC. */
export class SandboxProduct {
  private readonly intents;
  private readonly index;
  constructor(
    private readonly auth: SandboxMemberAuth,
    private readonly settings: SandboxSettings,
    pool: Pool,
    private readonly fetchImpl?: typeof fetch,
  ) {
    const cipher = new RecordCipher(
      'current',
      new Map([['current', settings.encryptionKey]]),
    );
    this.intents = new HelperStore<StoredXKOVAMemberActionIntent>(
      pool,
      `${settings.starter}:payment-intents`,
      cipher,
    );
    this.index = new HelperStore<Index>(
      pool,
      `${settings.starter}:product-index`,
      cipher,
    );
  }
  private tenant(resolved: Resolved) {
    return XKOVAClient.forTenant({
      baseUrl: this.settings.apiUrl,
      apiKey: resolved.binding.settings.apiKey,
      timeoutMs: UPSTREAM_TIMEOUT_MS,
      fetchImpl: this.fetchImpl,
    });
  }
  /** Select only verified, certified fungible test assets on eligible EVM networks. No hardcoded precision or network is used. */
  async catalog(resolved: Resolved) {
    const client = this.tenant(resolved);
    const [chains, tokens] = await Promise.all([
      client.chains.listAvailable(),
      client.workspaceTokens.list(),
    ]);
    return {
      assets: tokens.data.flatMap((token) => {
        const chain = chains.data.find(
          (chain) =>
            chain.chain_ref === token.chain_ref && chain.id === token.chain_id,
        );
        if (
          !chain ||
          !/^[1-9]\d{0,15}$/.test(token.chain_ref) ||
          !Number.isSafeInteger(Number(token.chain_ref)) ||
          chain.kind !== 'evm' ||
          !chain.is_testnet ||
          !['active', 'ready'].includes(chain.status) ||
          !token.rails_eligible ||
          token.asset_standard !== 'fungible' ||
          token.certification.direct_send !== 'certified' ||
          token.decimals === null ||
          !Number.isInteger(token.decimals) ||
          token.decimals < 0 ||
          token.decimals > 18
        )
          return [];
        return [
          {
            id: token.token_deployment_id,
            symbol: token.token_symbol,
            name: token.token_name,
            chainRef: token.chain_ref,
            chainId: chain.id,
            chainName: chain.name,
            decimals: token.decimals,
            funding:
              token.sandbox_ramp_available && token.token_symbol === 'dUSDC',
          },
        ];
      }),
    };
  }
  private async manager(resolved: Resolved) {
    const manager = await resolved.binding.auth.resolveActionIntents({
      reference: resolved.reference,
      sessionStore: this.auth.sessionStore,
      intentStore: this.intents,
    });
    // The session record is gone (ended or signed out since this request resolved it).
    if (!manager) throw new MemberSessionEndedError();
    return manager;
  }
  /** Stable exact identity/configuration scope, independent of cookies, credential rotation and auth TTL. */
  private owner(resolved: Resolved) {
    const provider = resolved.binding.settings,
      subjectHash = resolved.session.applicationData.subjectHash;
    if (!subjectHash)
      throw new ForbiddenException(
        'Sign in again to establish the exact provider subject binding',
      );
    return hash([
      this.settings.apiUrl,
      resolved.binding.tenantId,
      this.settings.workspaceId,
      provider.applicationId,
      provider.issuer,
      provider.clientId,
      provider.providerNamespace,
      resolved.session.accountHolderId,
      subjectHash,
    ]);
  }
  private async state(resolved: Resolved): Promise<Index> {
    return (
      (await this.index.get(this.owner(resolved))) ?? {
        expiresAt: 0,
        retainUntil: null,
      }
    );
  }
  private async save(resolved: Resolved, value: Index) {
    const owner = this.owner(resolved),
      durable = { ...value, expiresAt: 0, retainUntil: null };
    if (await this.index.get(owner)) await this.index.replace(owner, durable);
    else await this.index.put(owner, durable);
  }
  private frozenReview(
    resolved: Resolved,
    intent: StoredXKOVAMemberActionIntent,
  ) {
    if (intent.request.operation !== 'payment')
      throw new ForbiddenException(
        'Only a direct payment review belongs to this starter',
      );
    return {
      sessionHash: hash(resolved.reference),
      expiresAt: intent.expiresAt,
      digest: intent.inputDigest,
      values: intent.review,
      request: intent.request.body,
      configVersion: resolved.binding.settings.applicationConfigVersion,
      creationIdempotencyKey: intent.creationIdempotencyKey,
    };
  }
  /**
   * The member's own wallet on the asset's chain, gated on that chain's readiness entry rather than the
   * aggregate status (which reads `provisioning` while any other chain lags). The action itself can still
   * be refused with `wallet_monitoring_not_ready` if monitoring falls behind in between.
   */
  private async wallet(resolved: Resolved, id: string, chainRef: string) {
    const readiness = await resolved.resources.self.walletReadiness();
    const chains = ownedChainReadiness(
      readiness,
      resolved.session.accountHolderId,
    );
    const wallet = readiness.wallets.find(
      (wallet) =>
        wallet.id === id &&
        wallet.state === 'active' &&
        wallet.chain.ref === chainRef,
    );
    if (
      !wallet ||
      !chains.some(
        (entry) =>
          entry.walletId === wallet.id &&
          entry.chainRef === chainRef &&
          entry.ready,
      )
    )
      throw new BadRequestException(
        'Choose your ready wallet on the selected asset network',
      );
    return wallet;
  }
  /**
   * Display-only reads (balances, history) settle independently: an upstream failure of one is reported in
   * `unavailable` instead of failing the whole workspace, so readiness, consents and the saved review stay
   * usable. A member-session rejection and any local failure still fail the request as before.
   */
  private async optional<T>(route: string, read: () => Promise<T>) {
    try {
      return await read();
    } catch (error) {
      if (!(error instanceof XKOVAApiError) || isUpstreamSessionFailure(error))
        throw error;
      try {
        process.stderr.write(
          `${JSON.stringify({ event: 'read_degraded', route, failure: 'upstream', ...describeFailure(error) })}\n`,
        );
      } catch {
        /* Logging is diagnostic only. */
      }
      return undefined;
    }
  }
  /** Safe onboarding, balances and history. A readiness projection never grants action authorization. */
  async workspace(request: Request) {
    const resolved = await this.auth.require(request);
    const [wallet, action, consents, balances, activity, state, verification] =
      await Promise.all([
        resolved.resources.self.walletReadiness(),
        resolved.resources.self.actionReadiness(),
        resolved.resources.self.consents(),
        this.optional('balances', () => resolved.resources.self.balance()),
        this.optional('activity', () =>
          resolved.resources.self.transactions({ limit: 20 }),
        ),
        this.state(resolved),
        resolved.resources.self.verification(),
      ]);
    const unavailable = [
      ...(balances ? [] : ['balances' as const]),
      ...(activity ? [] : ['activity' as const]),
    ];
    if (
      wallet.wallets.some(
        (item) => item.account_holder_id !== resolved.session.accountHolderId,
      ) ||
      consents.account_holder_id !== resolved.session.accountHolderId
    )
      throw new ForbiddenException('Member binding rejected');
    return {
      walletStatus: wallet.status,
      walletChains: ownedChainReadiness(
        wallet,
        resolved.session.accountHolderId,
      ),
      actionEnabled: action.action_authorization_enabled,
      actionSetup: action.setup_status,
      verification: {
        required: verification.required,
        status: verification.status,
        url: verification.verification_url,
      },
      nextCursor: activity?.next_cursor ?? null,
      consentsCurrent: consents.consents_current,
      missingConsents: consents.missing_consents.map((policy) => ({
        type: policy.policy_type,
        version: policy.version,
        url: policy.url,
      })),
      balances: (balances?.balances ?? []).map((item) => ({
        walletId: item.wallet_id,
        symbol: item.token_symbol,
        tokenStandard: item.token_standard,
        tokenId: item.token_id,
        chainId: item.chain_id,
        balance:
          item.decimals === null
            ? item.balance
            : formatUnits(BigInt(item.balance), item.decimals),
        decimals: item.decimals,
      })),
      activity: (activity?.data ?? []).map((item) => ({
        id: item.payment_id,
        status: item.status,
        direction: item.direction,
        amount: item.gross_amount,
        symbol: item.token_symbol,
        createdAt: item.created_at,
        transactionHash: item.tx_ref,
      })),
      activeReview: state.activeReview ?? null,
      fundingReference: state.funding?.reference ?? null,
      ...(unavailable.length ? { unavailable } : {}),
    };
  }
  /** Cursor-bound member history; every page remains resolved from the current member session. */
  async activity(request: Request, cursor?: string) {
    const resolved = await this.auth.require(request),
      page = await resolved.resources.self.transactions({
        limit: 20,
        ...(cursor ? { cursor } : {}),
      });
    return {
      items: page.data.map((item) => ({
        id: item.payment_id,
        status: item.status,
        direction: item.direction,
        amount: item.gross_amount,
        symbol: item.token_symbol,
        createdAt: item.created_at,
        transactionHash: item.tx_ref,
      })),
      nextCursor: page.next_cursor,
    };
  }
  /** Explicit consent uses current upstream versions, never a browser-supplied policy or member selector. */
  async consent(request: Request) {
    const resolved = await this.auth.require(request, true);
    const current = await resolved.resources.self.consents();
    if (current.account_holder_id !== resolved.session.accountHolderId)
      throw new ForbiddenException('Member binding rejected');
    await resolved.resources.self.acceptConsents({
      accepted: current.missing_consents
        .filter((policy) => policy.policy_type !== 'marketing')
        .map((policy) => ({
          policy_type: policy.policy_type,
          version: policy.version,
          source: 'sps_starter',
        })),
    });
    return { ok: true };
  }
  /**
   * Upstream reads that decide whether a review may be saved for this exact state: the fence on an unresolved
   * earlier payment, catalog, wallet ownership, quote and simulation. Performs no write.
   */
  private async reviewChecks(
    resolved: Resolved,
    body: z.infer<typeof sandboxPaymentInputSchema>,
    state: Index,
  ) {
    if (
      state.activeReview &&
      state.activeReview !== body.reference &&
      state.stage !== 'review'
    ) {
      if (!state.paymentId)
        throw new ConflictException(
          'An existing creation is unresolved. Recover that review before starting another payment',
        );
      const payment = await this.ownedPayment(resolved, state.paymentId);
      if (
        !['confirmed', 'blocked', 'failed', 'cancelled'].includes(
          payment.status,
        )
      )
        throw new ConflictException(
          'The existing payment remains unresolved. Check its status before a new review',
        );
    }
    const asset = (await this.catalog(resolved)).assets.find(
      (asset) => asset.id === body.assetId,
    );
    if (!asset)
      throw new BadRequestException('The asset is no longer eligible');
    const wallet = await this.wallet(resolved, body.walletId, asset.chainRef);
    const amount = exactAmount(body.amount, asset.decimals);
    if (body.recipientAddress.toLowerCase() === wallet.address.toLowerCase())
      throw new BadRequestException('Choose a different recipient wallet');
    const preview = {
      account_holder_id: resolved.session.accountHolderId,
      from_wallet_id: wallet.id,
      to_address: body.recipientAddress,
      token_deployment_id: asset.id,
      gross_amount: amount,
      chain_ref: asset.chainRef,
      channel: 'end_user_web' as const,
      memo: body.memo || null,
    };
    // Quote and simulation use the preview contract. Only creation accepts display_type.
    const payment = { ...preview, display_type: 'p2p_send' as const };
    // Recovering the same frozen review must not replace it with a freshly varying quote.
    if (state.activeReview === body.reference) {
      const saved = state.review;
      if (!saved)
        throw new ConflictException(
          'The saved review snapshot is unavailable; keep this work fenced',
        );
      if (
        Object.entries(payment).some(
          ([key, value]) => Reflect.get(saved.request, key) !== value,
        )
      )
        throw new ConflictException(
          'Reviewed input changed. Explicitly start another review',
        );
      return { existing: true as const };
    }
    const [quote, simulation] = await Promise.all([
      resolved.resources.payments.quote(preview),
      resolved.resources.payments.simulate(preview),
    ]);
    if (
      !simulation.balance_sufficient ||
      !simulation.would_succeed ||
      quote.compliance_decision === 'block' ||
      quote.within_limits === false
    )
      throw new BadRequestException(
        'The payment is not currently feasible. Check funds, limits and member requirements',
      );
    return {
      existing: false as const,
      payment,
      amount,
      asset,
      wallet,
      quote,
      simulation,
    };
  }
  /**
   * Saves an immutable SDK review before any payment is created. Unknown active creation fences replacement reviews.
   * Upstream reads run before the owner lock; the lock covers only the local compare-and-write. If the saved
   * state changed meanwhile, the checks run again under the lock against the latest state.
   */
  async review(request: Request, input: unknown) {
    const resolved = await this.auth.require(request, true),
      body = sandboxPaymentInputSchema.parse(input);
    const snapshot = await this.state(resolved),
      checked = await this.reviewChecks(resolved, body, snapshot),
      manager = await this.manager(resolved);
    const state = await this.index.runExclusive(
      this.owner(resolved),
      async () => {
        const state = await this.state(resolved);
        const current =
          hash(state) === hash(snapshot)
            ? checked
            : await this.reviewChecks(resolved, body, state);
        if (current.existing) return state;
        const { payment, amount, asset, wallet, quote, simulation } = current;
        // Local SDK review store only; no upstream operation is made here.
        const intent = await manager.create({
          reference: body.reference,
          browserOrigin: this.settings.origin,
          reviewUri: `${this.settings.origin}/?review=${body.reference}`,
          request: { operation: 'payment', body: payment },
          review: {
            amount,
            amount_units: parseUnits(amount, asset.decimals).toString(),
            decimals: String(asset.decimals),
            recipient: body.recipientAddress,
            wallet: wallet.id,
            asset: asset.id,
            symbol: asset.symbol,
            network: asset.chainName,
            chain_ref: asset.chainRef,
            memo: body.memo,
            estimated_fee: simulation.fees.total_fee_amount,
            estimated_net: simulation.fees.net_amount,
            compliance: quote.compliance_decision ?? 'unknown',
          },
        });
        const next = {
          ...state,
          activeReview: body.reference,
          review: this.frozenReview(resolved, intent),
          stage: 'review' as const,
          paymentId: undefined,
        };
        await this.save(resolved, next);
        return next;
      },
    );
    return this.projectReview(resolved, body.reference, state);
  }
  /** Restores safe current work for the exact identity; old SDK session/proof authority is never rebound. */
  async readReview(request: Request, reference: string) {
    const resolved = await this.auth.require(request),
      state = await this.state(resolved);
    if (state.activeReview !== reference)
      throw new NotFoundException('Payment review not found');
    return this.projectReview(resolved, reference, state);
  }
  private async projectReview(
    resolved: Resolved,
    reference: string,
    state: Index,
  ) {
    const saved = state.review;
    if (!saved || state.activeReview !== reference)
      throw new NotFoundException('Payment review not found');
    const sameSession = saved.sessionHash === hash(resolved.reference),
      withinWindow = saved.expiresAt > Date.now();
    const payment = state.paymentId
      ? await this.paymentProjection(resolved, state.paymentId)
      : null;
    return {
      reference,
      digest: saved.digest,
      expiresAt: new Date(saved.expiresAt).toISOString(),
      stage: state.stage ?? 'review',
      review: saved.values,
      payment,
      canPrepare: !payment && sameSession && withinWindow,
      recoveryNote: payment
        ? 'This existing payment can be reconciled with your current exact member session. Fresh authorization remains required.'
        : (!sameSession || !withinWindow) && state.stage !== 'review'
          ? 'The creation outcome is unknown and its original authorization/review window ended. This work remains fenced; inspect current activity and use supported operator reconciliation before another payment.'
          : !sameSession || !withinWindow
            ? 'This unprepared review expired or belongs to an older application session. Explicitly start a new review; no payment was prepared.'
            : 'Explicit preparation or same-request recovery retains the original SDK idempotency identity.',
    };
  }
  /** Only the originating live session and unexpired SDK review can create/recover. Unknown old work remains fenced across new login and cleanup. */
  /**
   * The owner lock is deliberately held across the upstream payment creation: it orders the durable
   * `creating` checkpoint, the single SDK idempotency identity and the `prepared`/`unknown` outcome, so two
   * concurrent prepares cannot both create. Session resolution for the SDK manager and the post-creation
   * payment reads run outside the lock.
   */
  async prepare(request: Request, reference: string, digest: string) {
    const resolved = await this.auth.require(request, true),
      manager = await this.manager(resolved);
    const initial = await this.state(resolved);
    const reviewed = initial.review;
    if (
      initial.activeReview === reference &&
      !initial.paymentId &&
      reviewed?.digest === digest &&
      reviewed.sessionHash === hash(resolved.reference) &&
      reviewed.expiresAt > Date.now()
    ) {
      const { from_wallet_id: walletId, chain_ref: chainRef } =
        reviewed.request;
      if (!walletId || !chainRef)
        throw new ConflictException(
          'Restore the exact wallet and chain for this review',
        );
      await this.wallet(resolved, walletId, chainRef);
    }
    const state = await this.index.runExclusive(
      this.owner(resolved),
      async () => {
        const state = await this.state(resolved),
          saved = state.review;
        if (
          state.activeReview !== reference ||
          !saved ||
          saved.digest !== digest
        )
          throw new ConflictException('Restore the exact active review');
        if (state.paymentId) return state;
        if (
          saved.sessionHash !== hash(resolved.reference) ||
          saved.expiresAt <= Date.now()
        )
          throw new ConflictException(
            'The unknown creation remains fenced. An old session or expired review cannot be replayed; reconcile the existing operation before separate work',
          );
        const intent = await manager.read(reference);
        if (intent.inputDigest !== digest)
          throw new ConflictException('The exact SDK review changed');
        await this.save(resolved, { ...state, stage: 'creating' });
        try {
          const prepared = await manager.prepare(reference),
            next = {
              ...state,
              stage: 'prepared' as const,
              paymentId: prepared.prepared.resourceId,
            };
          await this.save(resolved, next);
          return next;
        } catch (error) {
          await this.save(resolved, { ...state, stage: 'unknown' });
          throw error;
        }
      },
    );
    return this.projectReview(resolved, reference, state);
  }
  private async ownedPayment(resolved: Resolved, id: string) {
    let payment: Payment;
    try {
      payment = await resolved.resources.payments.retrieve(id);
    } catch (error) {
      if (
        error instanceof XKOVAApiError &&
        (error.status === 403 || error.status === 404)
      )
        throw new NotFoundException('Payment not found');
      throw error;
    }
    if (
      payment.from_account_holder_id !== resolved.session.accountHolderId &&
      payment.to_account_holder_id !== resolved.session.accountHolderId
    )
      throw new NotFoundException('Payment not found');
    return payment;
  }
  /** Safe exact-resource state. Only authoritative confirmed status represents a completed payment. */
  async paymentProjection(resolved: Resolved, id: string) {
    const payment = await this.ownedPayment(resolved, id);
    let recovery: {
      can_continue: boolean;
      can_cancel: boolean;
      state: string;
    } = { can_continue: false, can_cancel: false, state: payment.status };
    if (payment.from_account_holder_id === resolved.session.accountHolderId)
      recovery = await resolved.resources.payments.recovery(id);
    const fee = payment.fee_snapshot.reduce(
      (sum, item) => sum + parseZeroUnits(item.computed_amount ?? '0'),
      0n,
    );
    return {
      digest: hash([
        payment.id,
        payment.from_wallet_id,
        payment.to_address.toLowerCase(),
        payment.token_deployment_id,
        payment.gross_amount,
        payment.net_amount,
        payment.fee_snapshot,
        payment.chain.ref,
        payment.memo,
      ]),
      id: payment.id,
      status: payment.status,
      canonicalStatus: payment.status_canonical,
      amount: payment.gross_amount,
      netAmount: payment.net_amount,
      fee: formatUnits(fee, 18),
      recipientAddress: payment.to_address,
      walletId: payment.from_wallet_id,
      assetId: payment.token_deployment_id,
      symbol: payment.token_symbol,
      chainRef: payment.chain.ref,
      transactionHash: payment.tx_ref,
      failureCode: payment.failure_reason_code,
      failureDetail: displayDetail(payment.failure_reason_detail),
      canContinue: recovery.can_continue,
      canCancel: recovery.can_cancel,
      recoveryState: recovery.state,
    };
  }
  /** Reads sender/recipient-owned detail independently of whether it appeared in a list. */
  async payment(request: Request, id: string) {
    return this.paymentProjection(await this.auth.require(request), id);
  }
  /** Requires both frozen review and currently displayed authoritative intent/fee digests before a fresh provider ceremony. */
  async authorize(
    request: Request,
    reference: string,
    digest: string,
    paymentDigest: string,
  ) {
    const resolved = await this.auth.require(request, true),
      state = await this.state(resolved),
      saved = state.review;
    if (
      state.activeReview !== reference ||
      !state.paymentId ||
      !saved ||
      saved.digest !== digest
    )
      throw new ConflictException(
        'Restore and review the exact existing payment first',
      );
    const payment = await this.ownedPayment(resolved, state.paymentId);
    if (
      payment.from_account_holder_id !== resolved.session.accountHolderId ||
      parseCanonicalUnits(
        payment.gross_amount,
        Number(saved.values.decimals),
      ) !== BigInt(saved.values.amount_units!) ||
      payment.chain.ref !== saved.request.chain_ref ||
      payment.to_address.toLowerCase() !==
        saved.request.to_address.toLowerCase() ||
      payment.from_wallet_id !== saved.request.from_wallet_id ||
      payment.token_deployment_id !== saved.request.token_deployment_id ||
      payment.memo !== saved.request.memo
    )
      throw new ForbiddenException(
        'Created payment differs from the frozen review',
      );
    if (
      (await this.paymentProjection(resolved, payment.id)).digest !==
      paymentDigest
    )
      throw new ConflictException(
        'Payment fees or intent changed. Refresh and review the authoritative payment again',
      );
    const recovery = await resolved.resources.payments.recovery(payment.id);
    if (!recovery.can_continue)
      throw new ConflictException(
        'This payment cannot currently continue. Read its authoritative status',
      );
    return this.auth.beginAction(resolved, payment.id, reference);
  }
  /** Explicit payer-only cancellation uses the supported recovery operation with one deterministic idempotency identity. */
  async cancel(request: Request, id: string) {
    const resolved = await this.auth.require(request, true),
      payment = await this.ownedPayment(resolved, id);
    if (payment.from_account_holder_id !== resolved.session.accountHolderId)
      throw new ForbiddenException('Only the payer can cancel');
    await resolved.resources.payments.cancelForMember(id, {
      idempotencyKey: `sps-cancel-${hash([resolved.session.accountHolderId, id])}`,
    });
    return this.paymentProjection(resolved, id);
  }
  private fundingProjection(
    reference: string,
    symbol: string,
    value?: Funding,
    unknown = false,
    canRecover = false,
  ) {
    return {
      reference,
      id: value?.id ?? null,
      state: value?.state ?? (unknown ? 'unknown' : 'pending'),
      amount: value?.amount ?? '0',
      symbol,
      fee: value?.quote_partner_fee_fiat ?? null,
      stablecoinAmount: value?.quote_stablecoin_amount ?? null,
      transactionHash:
        value?.state === 'settled' ? (value.transaction_hash ?? null) : null,
      failureCode: value?.failure_reason_code ?? null,
      canRecover,
      recoveryNote:
        !value && !canRecover
          ? 'Unknown funding remains fenced beyond authentication expiry. Inspect activity and use supported reconciliation; do not replace or replay it.'
          : 'Check this retained request. Only authoritative settled status is complete.',
    };
  }
  /**
   * State checks plus the upstream reads needed to build a new funding operation (catalog, wallet, banking
   * context). Returns the retained operation when one exists for this reference. Performs no write.
   */
  private async fundingChecks(
    resolved: Resolved,
    body: z.infer<typeof sandboxFundingInputSchema>,
    state: Index,
  ): Promise<{ operation: NonNullable<Index['funding']>; created: boolean }> {
    const digest = hash(body),
      operation = state.funding;
    if (
      operation &&
      operation.reference !== body.reference &&
      (!operation.result ||
        !isTerminal('FundingRequestState', operation.result.state))
    )
      throw new ConflictException(
        'The previous funding request remains unresolved. Check its existing status',
      );
    if (operation?.reference === body.reference && operation.digest !== digest)
      throw new ConflictException(
        'Funding input changed for the retained operation',
      );
    if (operation && operation.reference === body.reference) {
      if (
        !operation.result &&
        operation.creationSessionHash === hash(resolved.reference) &&
        operation.createdAt + 3600000 > Date.now()
      ) {
        if (operation.body.chain.kind !== 'evm')
          throw new ConflictException(
            'Restore the exact chain for this funding request',
          );
        const wallet = await this.wallet(
          resolved,
          operation.input.walletId,
          String(operation.body.chain.chain_id),
        );
        if (
          wallet.address.toLowerCase() !==
          operation.body.destination_address.toLowerCase()
        )
          throw new ConflictException('The retained funding wallet changed');
      }
      return { operation, created: false };
    }
    const asset = (await this.catalog(resolved)).assets.find(
      (asset) => asset.id === body.assetId && asset.funding,
    );
    if (!asset)
      throw new BadRequestException(
        'Choose a sandbox funding eligible dUSDC asset',
      );
    const wallet = await this.wallet(resolved, body.walletId, asset.chainRef),
      bank = await resolved.resources.self.sandboxBankingContext();
    if (bank.account_holder_id !== resolved.session.accountHolderId)
      throw new ForbiddenException('Banking context ownership rejected');
    const amount = exactAmount(body.amount, 2);
    if (parseUnits(amount, 2) > 10000n)
      throw new BadRequestException(
        'Sandbox funding is capped at 100.00 USD per request',
      );
    return {
      created: true,
      operation: {
        reference: body.reference,
        digest,
        input: body,
        creationSessionHash: hash(resolved.reference),
        createdAt: Date.now(),
        key: `sps-funding-${body.reference}`,
        symbol: asset.symbol,
        body: {
          account_holder_id: resolved.session.accountHolderId,
          fiat_amount: amount,
          fiat: 'USD',
          stablecoin: 'dUSDC',
          chain: {
            kind: 'evm',
            // Public EVM catalog refs carry the decimal chain ID.
            chain_id: Number(asset.chainRef),
          },
          source_bank_account_id: bank.savings_bank_account_id,
          pool_bank_account_id: bank.pool_bank_account_id,
          destination_address: wallet.address,
          memo: 'SPS sandbox member funding',
        },
      },
    };
  }
  /**
   * Sandbox conversion request always targets a verified member-owned ready wallet and derived banking context.
   * Eligibility reads run before the owner lock. The lock is deliberately held across the upstream funding
   * creation: it orders the retained operation, its single idempotency key and the `unknown` fence, so a
   * concurrent request cannot replace or duplicate an unresolved funding request.
   */
  async fund(request: Request, input: unknown) {
    const resolved = await this.auth.require(request, true),
      body = sandboxFundingInputSchema.parse(input);
    const snapshot = await this.state(resolved),
      checked = await this.fundingChecks(resolved, body, snapshot);
    return this.index.runExclusive(this.owner(resolved), async () => {
      const state = await this.state(resolved);
      const current =
        hash(state) === hash(snapshot)
          ? checked
          : await this.fundingChecks(resolved, body, state);
      let operation = current.operation;
      if (current.created)
        await this.save(resolved, { ...state, funding: operation });
      if (!operation.result) {
        if (
          operation.creationSessionHash !== hash(resolved.reference) ||
          operation.createdAt + 3600000 <= Date.now()
        )
          throw new ConflictException(
            'The unknown funding creation remains fenced. A new login or expired operation cannot replay it; use supported reconciliation before another request',
          );
        try {
          operation = {
            ...operation,
            result: await resolved.resources.ramps.createFunding(
              operation.body,
              { idempotencyKey: operation.key },
            ),
            unknown: false,
          };
        } catch (error) {
          await this.save(resolved, {
            ...state,
            funding: { ...operation, unknown: true },
          });
          throw error;
        }
        await this.save(resolved, { ...state, funding: operation });
      }
      return this.fundingProjection(
        operation.reference,
        operation.symbol,
        operation.result,
        operation.unknown,
        operation.creationSessionHash === hash(resolved.reference) &&
          operation.createdAt + 3600000 > Date.now(),
      );
    });
  }
  /** Reuses the retained immutable request and key after response loss; callers cannot supply replacement funding input. */
  async retryFunding(request: Request, reference: string) {
    const resolved = await this.auth.require(request, true),
      operation = (await this.state(resolved)).funding;
    if (!operation || operation.reference !== reference)
      throw new NotFoundException('Funding request not found');
    return this.fund(request, operation.input);
  }
  /** Reconciles only the retained funding resource; unknown creation stays fenced until deliberate same-request recovery. */
  async funding(request: Request, reference: string) {
    const resolved = await this.auth.require(request),
      state = await this.state(resolved),
      operation = state.funding;
    if (!operation || operation.reference !== reference)
      throw new NotFoundException('Funding request not found');
    if (!operation.result)
      return {
        ...this.fundingProjection(
          reference,
          operation.symbol,
          undefined,
          operation.unknown,
          operation.creationSessionHash === hash(resolved.reference) &&
            operation.createdAt + 3600000 > Date.now(),
        ),
        amount: operation.body.fiat_amount,
      };
    const result = await resolved.resources.ramps.getFunding(
      operation.result.id,
    );
    if (
      result.account_holder_id !== resolved.session.accountHolderId ||
      result.workspace_id !== this.settings.workspaceId
    )
      throw new ForbiddenException('Funding ownership rejected');
    // The upstream read above holds no lock or connection. Lock only to compare-and-write a changed outcome.
    if (hash(operation.result) !== hash(result) || operation.unknown)
      await this.index.runExclusive(this.owner(resolved), async () => {
        const latest = await this.state(resolved);
        if (
          latest.funding?.reference === reference &&
          (!latest.funding.result ||
            hash(latest.funding.result) !== hash(result) ||
            latest.funding.unknown)
        )
          await this.save(resolved, {
            ...latest,
            funding: { ...latest.funding, result, unknown: false },
          });
      });
    return this.fundingProjection(reference, operation.symbol, result);
  }
}
function parseZeroUnits(value: string) {
  if (!/^(0|[1-9]\d{0,18})(\.\d{1,18})?$/.test(value))
    throw new ServiceUnavailableException('Invalid authoritative fee amount');
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole) * 10n ** 18n + BigInt(fraction.padEnd(18, '0') || '0');
}

function exactAmount(value: string, decimals: number) {
  try {
    return formatUnits(parseUnits(value, decimals), decimals);
  } catch {
    throw new BadRequestException(
      'Enter a positive amount within the asset precision and supported limits',
    );
  }
}
