import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { createMemberActionReference } from '@xkova/browser';
import {
  chainWalletReady,
  sandboxActionLaunchSchema,
  sandboxChainReadinessSchema,
  sandboxCatalogSchema,
  sandboxFundingSchema,
  sandboxPaymentSchema,
  sandboxReviewSchema,
  sandboxWorkspaceSchema,
  type LiveSession,
  liveWalletSchema,
} from '@starter/contracts';
import { request, RequestFailure } from '../api/client.js';
import {
  InformationDialog,
  useNotifications,
} from '../components/Notifications.js';
import { TourControls, useDemoTour } from '../components/DemoTour.js';
import { watchReadiness } from './readiness.js';
import {
  isInterruptedMutation,
  isSessionEnded,
  walletActionApplied,
} from './mutation-recovery.js';

type Session = Extract<LiveSession, { signedIn: true }>;
type Review = z.infer<typeof sandboxReviewSchema>;
type Funding = z.infer<typeof sandboxFundingSchema>;
const ok = z.object({ ok: z.literal(true) });
/** Wallet readiness only; the action projection is read through the workspace view. */
const readinessSchema = z.object({
  wallet: z.object({
    status: z.string(),
    wallets: z.array(liveWalletSchema),
    chains: z.array(sandboxChainReadinessSchema),
  }),
});
type Readiness = z.infer<typeof readinessSchema>;

/** The real wallet journey. Reviews survive redirects through opaque locators; no provider proof or financial credential is stored here. */
export function SandboxProduct({
  session,
  wallets,
  onRefresh,
  onSessionEnded,
}: {
  session: Session;
  wallets: z.infer<typeof liveWalletSchema>[];
  onRefresh: () => Promise<void>;
  /** The BFF ended this member session after an upstream authentication failure. */
  onSessionEnded: () => void;
}) {
  const [workspace, setWorkspace] =
    useState<z.infer<typeof sandboxWorkspaceSchema>>();
  const [catalog, setCatalog] =
    useState<z.infer<typeof sandboxCatalogSchema>>();
  const [review, setReview] = useState<Review>();
  const [funding, setFunding] = useState<Funding>();
  const [busy, setBusy] = useState(false);
  const [assetId, setAssetId] = useState('');
  const [walletId, setWalletId] = useState('');
  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('');
  const [memo, setMemo] = useState('');
  const [fundAmount, setFundAmount] = useState('10.00');
  const [receipt, setReceipt] =
    useState<z.infer<typeof sandboxPaymentSchema>>();
  const [recoverAuthorization, setRecoverAuthorization] = useState(false);
  const gate = useRef(false),
    alive = useRef(true),
    generation = useRef(0);
  const editing = useRef(false);
  const fundingAttempt = useRef<
    | { reference: string; walletId: string; assetId: string; amount: string }
    | undefined
  >(undefined);
  const reviewAttempt = useRef<ReturnType<typeof paymentInput> | undefined>(
    undefined,
  );
  const lifecycle = useRef(new AbortController());
  const { error, notify: deliver, dismiss } = useNotifications();
  function notify(input: Parameters<typeof deliver>[0]) {
    if (alive.current) deliver(input);
  }
  /** The client applies the read or mutation budget; this only adds the component lifecycle abort. */
  function call<T>(
    path: string,
    schema: z.ZodType<T>,
    options: Parameters<typeof request>[2] = {},
  ) {
    return request(path, schema, {
      ...options,
      signal: options.signal
        ? AbortSignal.any([lifecycle.current.signal, options.signal])
        : lifecycle.current.signal,
    });
  }
  /** Reports a failure, or returns the member to sign-in when the BFF ended the session. */
  function report(reason: unknown, key: string) {
    if (!alive.current) return;
    if (isSessionEnded(reason)) onSessionEnded();
    else error(reason, key);
  }
  const asset = catalog?.assets.find((asset) => asset.id === assetId);
  const eligible = wallets.filter(
    (wallet) =>
      wallet.state === 'active' && wallet.monitoringStatus === 'ready',
  );
  const frozen = !!review && review.stage !== 'review';
  function paymentInput() {
    return {
      reference: createMemberActionReference(),
      walletId,
      assetId,
      recipientAddress: recipient,
      amount,
      memo,
    };
  }
  /**
   * The workspace and catalog reads settle independently: one failure keeps whatever the other returned
   * on the page, then is rethrown for the caller to report. Saved review and funding reads need the workspace.
   */
  async function read(signal?: AbortSignal) {
    const token = ++generation.current;
    const [workspaceRead, catalogRead] = await Promise.allSettled([
      call('/live/workspace', sandboxWorkspaceSchema, { signal }),
      call('/live/catalog', sandboxCatalogSchema, { signal }),
    ]);
    if (signal?.aborted || !alive.current || token !== generation.current)
      return;
    if (catalogRead.status === 'fulfilled') {
      const assets = catalogRead.value;
      setCatalog(assets);
      setAssetId((current) => current || assets.assets[0]?.id || '');
    }
    if (workspaceRead.status === 'rejected') throw workspaceRead.reason;
    const next = workspaceRead.value;
    setWorkspace(next);
    setWalletId((current) => current || eligible[0]?.id || '');
    const marker = new URLSearchParams(window.location.search);
    const reference =
      marker.get('review') ?? (editing.current ? null : next.activeReview);
    if (reference) {
      const saved = await call(
        `/live/reviews/${encodeURIComponent(reference)}`,
        sandboxReviewSchema,
        { signal },
      );
      if (signal?.aborted || !alive.current || token !== generation.current)
        return;
      setReview(saved);
      setAmount(saved.review.amount ?? '');
      setRecipient(saved.review.recipient ?? '');
      setMemo(saved.review.memo ?? '');
      setAssetId(saved.review.asset ?? '');
      setWalletId(saved.review.wallet ?? '');
    }
    if (next.fundingReference) {
      const saved = await call(
        `/live/funding/${next.fundingReference}`,
        sandboxFundingSchema,
        { signal },
      );
      if (!signal?.aborted && alive.current && token === generation.current)
        setFunding(saved);
    }
    if (catalogRead.status === 'rejected') throw catalogRead.reason;
  }
  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    lifecycle.current = controller;
    const action = new URLSearchParams(window.location.search).get('action');
    setRecoverAuthorization(action === 'recoverable');
    if (action === 'passkey-required') {
      notify({
        kind: 'error',
        title: 'Passkey Required To Sign',
        message:
          'This payment still needs approval. Confirm that a passkey for this account is available in your browser. Then authorize this same payment and choose your passkey at your identity provider. If there is no passkey option, ask your workspace administrator to check the provider setup.',
        key: 'payment-authorization',
      });
    } else if (action) {
      notify({
        kind: 'error',
        title:
          action === 'recoverable'
            ? 'Authorization Needs Recovery'
            : 'Fresh Authorization Not Completed',
        message:
          action === 'recoverable'
            ? 'The provider proof was saved. Recover this exact authorization deliberately.'
            : 'The payment remains unchanged. Refresh its status, then explicitly authorize this same payment again when ready.',
        key: 'payment-authorization',
      });
    }
    void read(controller.signal).catch((reason) => {
      if (!controller.signal.aborted) report(reason, 'wallet-workspace');
    });
    return () => {
      alive.current = false;
      generation.current++;
      controller.abort();
      dismiss('sandbox-product-request');
    };
  }, [session.accountHolderId]);
  useEffect(() => {
    const payment = review?.payment;
    if (
      !payment ||
      ['confirmed', 'blocked', 'failed', 'cancelled'].includes(payment.status)
    )
      return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined,
      attempt = 0;
    const deadline = Date.now() + 120000;
    async function poll() {
      try {
        const next = await call(
          `/live/payments/${payment!.id}`,
          sandboxPaymentSchema,
          { signal: controller.signal },
        );
        if (controller.signal.aborted || !alive.current) return;
        setReview((current) =>
          current?.payment?.id === next.id
            ? { ...current, payment: next }
            : current,
        );
        if (next.status === 'confirmed') {
          notify({
            kind: 'success',
            title: 'Payment Confirmed',
            message: 'The exact payment has authoritative confirmed status.',
          });
          return;
        }
        if (['blocked', 'failed', 'cancelled'].includes(next.status)) return;
        if (Date.now() >= deadline) {
          notify({
            kind: 'info',
            title: 'Payment Still Unresolved',
            message:
              'Automatic status checks ended. Refresh this existing payment deliberately; no mutation was retried.',
          });
          return;
        }
        timer = setTimeout(
          () => void poll(),
          Math.min(10000, 1500 * 2 ** attempt++),
        );
      } catch (reason) {
        if (!controller.signal.aborted) report(reason, 'payment-status');
      }
    }
    timer = setTimeout(() => void poll(), 1500);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [review?.payment?.id, review?.payment?.status]);
  /**
   * The selected asset's chain decides the gate: the aggregate status reads `provisioning` while any one
   * chain's monitoring lags, so it must never block an action on a ready chain. Before an asset is chosen,
   * any ready chain counts. The server checks that chain's entry again for every review.
   */
  const targetChain = asset?.chainRef;
  const chainReady = (chains: Readiness['wallet']['chains'] | undefined) =>
    !!chains &&
    (targetChain
      ? chainWalletReady(chains, targetChain)
      : chains.some((entry) => entry.ready));
  const walletReady = chainReady(workspace?.walletChains);
  const anyChainReady = !!workspace?.walletChains.some((entry) => entry.ready);
  /** Applies a fresh wallet readiness read; a transition to ready refreshes the member wallet list for the selector. */
  function applyReadiness(value: Readiness) {
    if (!alive.current) return;
    setWorkspace((current) =>
      current
        ? {
            ...current,
            walletStatus: value.wallet.status,
            walletChains: value.wallet.chains,
          }
        : current,
    );
    if (!chainReady(value.wallet.chains) || walletReady) return;
    const ready = value.wallet.wallets.find(
      (wallet) =>
        wallet.state === 'active' && wallet.monitoringStatus === 'ready',
    );
    setWalletId((current) => current || ready?.id || '');
    void onRefresh().catch(() => {});
  }
  useEffect(() => {
    // A chain's monitoring can briefly lag for an active wallet. Re-check that chain on a bounded backoff
    // so Save Exact Review enables without a reload; the server-side gate is unchanged.
    if (!workspace || walletReady) return;
    const watch = watchReadiness({
      check: (signal) => call('/live/readiness', readinessSchema, { signal }),
      isReady: (value) => chainReady(value.wallet.chains),
      onResult: applyReadiness,
      paused: () => document.hidden || gate.current,
    });
    const recheck = () => {
      if (!document.hidden) watch.checkNow();
    };
    addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', recheck);
    return () => {
      removeEventListener('focus', recheck);
      document.removeEventListener('visibilitychange', recheck);
      watch.stop();
    };
  }, [!!workspace, walletReady, targetChain, session.accountHolderId]);
  /**
   * Runs one action. When a mutation's response never arrives, `recovery.reconcile` re-reads the affected
   * state and reports whether the operation took effect (`undefined`: the state cannot show it). The page
   * then continues from that real state. Nothing here submits the mutation again.
   */
  async function execute(
    work: () => Promise<void>,
    recovery?: {
      label: string;
      next?: string;
      reconcile: () => Promise<boolean | undefined>;
    },
  ) {
    if (gate.current) return;
    gate.current = true;
    setBusy(true);
    notify({
      kind: 'pending',
      title: 'Checking This Request',
      message:
        'The server is checking your current member and exact saved operation.',
      key: 'sandbox-product-request',
    });
    try {
      await work();
    } catch (reason) {
      if (!alive.current) {
        /* This member view is gone; say nothing about it. */
      } else if (isSessionEnded(reason)) onSessionEnded();
      else if (recovery && isInterruptedMutation(reason)) {
        const applied = await recovery.reconcile().catch(() => false);
        if (alive.current)
          notify(
            applied
              ? {
                  kind: 'info',
                  title: 'Request Completed',
                  message: `The ${recovery.label} was recorded even though the connection ended early. Its current state is shown below.${recovery.next ? ` ${recovery.next}` : ''}`,
                  key: 'wallet-action',
                }
              : applied === undefined
                ? {
                    kind: 'info',
                    title: 'Current State Re-Read',
                    message: `The connection ended before the ${recovery.label} result arrived. The current state is shown below; nothing was sent again.`,
                    key: 'wallet-action',
                  }
                : {
                    kind: 'error',
                    title: 'Outcome Not Confirmed',
                    message: `The connection ended before the ${recovery.label} result arrived, and the current state does not show it yet. Refresh the existing state; retrying reuses the same retained operation and never creates a second one.`,
                    key: 'wallet-action',
                  },
          );
        await read().catch(() => {});
      } else {
        error(reason, 'wallet-action');
        await read().catch(() => {});
      }
    } finally {
      gate.current = false;
      if (alive.current) {
        setBusy(false);
        dismiss('sandbox-product-request');
      }
    }
  }
  async function mutation(path: string, body: unknown) {
    return call(path, ok, { body, csrf: session.csrf });
  }
  /** Re-reads the current saved review, or undefined when no review with this reference is active. */
  async function savedReview(reference: string) {
    try {
      return await call(
        `/live/reviews/${encodeURIComponent(reference)}`,
        sandboxReviewSchema,
      );
    } catch (reason) {
      if (reason instanceof RequestFailure && reason.status === 404)
        return undefined;
      throw reason;
    }
  }
  async function provision() {
    await execute(
      async () => {
        await call(
          '/live/wallets/provision',
          z.object({ status: z.string() }),
          { body: {}, csrf: session.csrf },
        );
        await onRefresh();
        await read();
        notify({
          kind: 'info',
          title: 'Provisioning Requested',
          message:
            'The canonical job was resumed. Refresh readiness; this acknowledgment is not a ready wallet.',
        });
      },
      {
        label: 'wallet provisioning request',
        // Readiness is advisory; a re-read cannot prove this request was the one that took effect.
        reconcile: async () => {
          await onRefresh();
          return undefined;
        },
      },
    );
  }
  async function accept() {
    await execute(
      async () => {
        await mutation('/live/consents', {});
        await read();
        notify({
          kind: 'success',
          title: 'Policies Accepted',
          message:
            'The current required versions were recorded for your member.',
        });
      },
      {
        label: 'policy acceptance',
        reconcile: async () =>
          walletActionApplied('consents', {
            workspace: await call('/live/workspace', sandboxWorkspaceSchema),
          }),
      },
    );
  }
  async function saveReview() {
    if (gate.current) return;
    // Re-check the wallet gate when the member tries the action; the server enforces it independently.
    const fresh = await call('/live/readiness', readinessSchema).catch(
      () => undefined,
    );
    if (!alive.current) return;
    if (fresh) applyReadiness(fresh);
    if (fresh && !chainReady(fresh.wallet.chains)) {
      notify({
        kind: 'error',
        title: 'Wallet Not Ready',
        message:
          'Your wallet on this network is still being prepared. Saving a review becomes available when that network reports ready.',
        key: 'wallet-action',
      });
      return;
    }
    reviewAttempt.current ??= paymentInput();
    const attempt = reviewAttempt.current;
    function show(saved: Review) {
      editing.current = false;
      setReview(saved);
      window.history.replaceState({}, '', `/?review=${saved.reference}`);
    }
    await execute(
      async () => {
        const saved = await call('/live/reviews', sandboxReviewSchema, {
          body: attempt,
          csrf: session.csrf,
        });
        if (!alive.current) return;
        show(saved);
        notify({
          kind: 'info',
          title: 'Review Saved',
          message:
            'The exact amount, recipient and asset are frozen. Creating the payment is a separate action.',
        });
      },
      {
        label: 'payment review',
        next: 'Creating the payment is a separate action.',
        reconcile: async () => {
          const saved = await savedReview(attempt.reference);
          if (saved && alive.current) show(saved);
          return walletActionApplied('review', { review: saved });
        },
      },
    );
  }
  async function prepare() {
    if (!review) return;
    const reference = review.reference;
    await execute(
      async () => {
        const saved = await call(
          `/live/reviews/${reference}/prepare`,
          sandboxReviewSchema,
          { body: { digest: review.digest }, csrf: session.csrf },
        );
        if (!alive.current) return;
        setReview(saved);
        await read();
        notify({
          kind: 'info',
          title: 'Payment Created',
          message:
            'Review the authoritative fees and net amount before fresh authorization. No settlement is implied.',
        });
      },
      {
        label: 'payment creation',
        next: 'Review its authoritative fees, then authorize this same payment.',
        reconcile: async () => {
          const saved = await savedReview(reference);
          if (saved && alive.current) setReview(saved);
          return walletActionApplied('prepare', { review: saved });
        },
      },
    );
  }
  /** A lost launch response has no URL to follow; the payment is re-read and authorizing again is the member's choice. */
  const launchRecovery = {
    label: 'authorization launch',
    reconcile: async () => {
      if (review) {
        const saved = await savedReview(review.reference);
        if (saved && alive.current) setReview(saved);
      }
      return undefined;
    },
  };
  async function authorize() {
    if (!review) return;
    await execute(async () => {
      const result = await call(
        `/live/reviews/${review.reference}/authorize`,
        sandboxActionLaunchSchema,
        {
          body: {
            digest: review.digest,
            paymentDigest: review.payment?.digest,
          },
          csrf: session.csrf,
        },
      );
      if (alive.current) window.location.assign(result.authorizationUrl);
    }, launchRecovery);
  }
  async function recover() {
    if (!review) return;
    await execute(async () => {
      const result = await call(
        `/live/reviews/${review.reference}/recover-authorization`,
        z.object({ authorizationUrl: z.url() }),
        { body: {}, csrf: session.csrf },
      );
      if (alive.current) window.location.assign(result.authorizationUrl);
    }, launchRecovery);
  }
  async function fund() {
    fundingAttempt.current ??= {
      reference: crypto.randomUUID(),
      walletId,
      assetId,
      amount: fundAmount,
    };
    const recovering = funding?.state === 'unknown',
      reference = recovering
        ? funding.reference
        : fundingAttempt.current.reference;
    await execute(
      async () => {
        const result = await call(
          recovering ? `/live/funding/${reference}/recover` : '/live/funding',
          sandboxFundingSchema,
          {
            body: recovering ? {} : fundingAttempt.current,
            csrf: session.csrf,
          },
        );
        if (!alive.current) return;
        setFunding(result);
        await read();
        notify({
          kind: result.state === 'settled' ? 'success' : 'info',
          title:
            result.state === 'settled'
              ? 'Funding Settled'
              : 'Funding Status Saved',
          message:
            result.state === 'settled'
              ? 'The authoritative funding request is settled. Check the observed wallet balance.'
              : 'Keep this request identity and check its existing status.',
        });
      },
      {
        label: 'funding request',
        // Only the retained request with this exact reference is read; no replacement funding is created.
        reconcile: async () => {
          let saved;
          try {
            saved = await call(
              `/live/funding/${reference}`,
              sandboxFundingSchema,
            );
          } catch (reason) {
            if (reason instanceof RequestFailure && reason.status === 404)
              return false;
            throw reason;
          }
          if (alive.current) setFunding(saved);
          return walletActionApplied('funding', { funding: saved });
        },
      },
    );
  }
  async function refreshStatus() {
    await execute(async () => {
      await read();
      await onRefresh();
    });
  }
  async function detail(id: string) {
    await execute(async () => {
      const value = await call(
        `/live/payments/${encodeURIComponent(id)}`,
        sandboxPaymentSchema,
      );
      if (alive.current) setReceipt(value);
    });
  }
  async function loadMore() {
    if (!workspace?.nextCursor) return;
    await execute(async () => {
      const page = await call(
        `/live/activity?cursor=${encodeURIComponent(workspace.nextCursor!)}`,
        z
          .object({
            items: sandboxWorkspaceSchema.shape.activity,
            nextCursor: z.string().nullable(),
          })
          .strict(),
      );
      if (alive.current)
        setWorkspace((current) =>
          current
            ? {
                ...current,
                activity: [
                  ...current.activity,
                  ...page.items.filter(
                    (item) =>
                      !current.activity.some(
                        (existing) => existing.id === item.id,
                      ),
                  ),
                ],
                nextCursor: page.nextCursor,
              }
            : current,
        );
    });
  }
  async function cancel() {
    if (!review?.payment) return;
    const id = review.payment.id;
    await execute(
      async () => {
        const result = await call(
          `/live/payments/${id}/cancel`,
          sandboxPaymentSchema,
          { body: {}, csrf: session.csrf },
        );
        await read();
        notify({
          kind: 'info',
          title: 'Payment Cancellation',
          message: `Payment status: ${result.status}. Follow this same payment for any later change.`,
        });
      },
      {
        label: 'payment cancellation',
        reconcile: async () =>
          walletActionApplied('cancel', {
            payment: await call(
              `/live/payments/${encodeURIComponent(id)}`,
              sandboxPaymentSchema,
            ),
          }),
      },
    );
  }
  function edit() {
    editing.current = true;
    setReview(undefined);
    reviewAttempt.current = undefined;
    setRecoverAuthorization(false);
    window.history.replaceState({}, '', '/');
  }
  const step = !workspace?.consentsCurrent
    ? 'policies'
    : !walletReady
      ? 'wallet'
      : !review
        ? 'send'
        : !review.payment
          ? 'review'
          : review.payment.status === 'confirmed'
            ? 'complete'
            : 'payment';
  const actionTarget =
    step === 'policies'
      ? '#sandbox-consent'
      : step === 'wallet'
        ? '#sandbox-provision'
        : step === 'send'
          ? '#sandbox-recipient'
          : !review?.payment
            ? review?.canPrepare
              ? '#sandbox-prepare'
              : '#sandbox-refresh'
            : review.payment.canContinue
              ? '#sandbox-authorize'
              : review.payment.status === 'confirmed'
                ? '#sandbox-new-payment'
                : '#sandbox-refresh';
  useDemoTour(
    workspace
      ? {
          id: `sandbox-${step}`,
          title:
            step === 'complete' ? 'Confirmed Payment' : 'Your Member Wallet',
          instruction:
            'Inspect the saved state, then use the actual control when ready. Explanatory controls never authorize or move money.',
          actionTarget,
          points: [
            {
              target: actionTarget,
              title: 'Exact Member Authority',
              body: 'The backend derives your member and wallet. Fresh provider authorization, the controlled wallet signature and confirmed settlement are separate.',
            },
          ],
          complete: step === 'complete',
        }
      : undefined,
    busy,
  );
  return (
    <div id="sandbox-product">
      <div className="sandbox-actions">
        <TourControls />
        <button
          className="secondary"
          disabled={busy}
          id="sandbox-refresh"
          onClick={() => void refreshStatus()}
        >
          Refresh Wallet Status
        </button>
      </div>
      <ol className="flow-strip" aria-label="Wallet Progress">
        <li>Member Session</li>
        <li>Policies And Wallet</li>
        <li>Funding And Review</li>
        <li>Fresh Authorization</li>
        <li>Confirmed Result</li>
      </ol>
      <section className="card" id="sandbox-policies">
        <h2>Policies And Wallet Readiness</h2>
        <p>
          Wallet: {workspace?.walletStatus ?? 'Unknown'} · Action setup:{' '}
          {workspace?.actionSetup ?? 'Unknown'}
        </p>
        {workspace && asset && (
          <p id="sandbox-chain-readiness">
            {asset.chainName} wallet: {walletReady ? 'ready' : 'not ready yet'}.
            Actions on this network follow its own readiness, not other
            networks.
          </p>
        )}
        {workspace?.missingConsents
          .filter((policy) => policy.type !== 'marketing')
          .map((policy) => (
            <p key={policy.type}>
              <a href={policy.url} target="_blank" rel="noreferrer">
                Review{' '}
                {policy.type === 'tos' ? 'Terms Of Service' : 'Privacy Policy'}
              </a>{' '}
              · Version {policy.version}
            </p>
          ))}
        {workspace && !workspace.consentsCurrent && (
          <button
            disabled={busy}
            id="sandbox-consent"
            onClick={() => void accept()}
          >
            Accept Required Policies
          </button>
        )}
        {workspace && !anyChainReady && (
          <button
            id="sandbox-provision"
            disabled={busy || !workspace?.consentsCurrent}
            onClick={() => void provision()}
          >
            Provision My Canonical Wallet
          </button>
        )}
        <p>
          Provisioning uses your exact member. Readiness grants no payment
          signature.
        </p>
      </section>
      {workspace?.verification.required && (
        <section className="card">
          <h2>Member Verification</h2>
          <p>
            Status: {workspace.verification.status}. Complete the required
            verification before dependent financial actions.
          </p>
          {workspace.verification.url && (
            <a href={workspace.verification.url} rel="noreferrer">
              Continue Verification
            </a>
          )}
        </section>
      )}
      <section className="card">
        <h2>Wallet Balances</h2>
        {workspace?.unavailable?.includes('balances') ? (
          <p role="status">
            Balances are temporarily unavailable. Use Refresh Wallet Status to
            check again. Your wallet and saved payment remain available.
          </p>
        ) : workspace?.balances.length ? (
          workspace.balances.map((balance, index) => (
            <p key={index}>
              {balance.balance} {balance.symbol ?? 'Asset'}
              {balance.tokenId != null &&
                ` · ${balance.tokenStandard.toUpperCase()} #${balance.tokenId}`}
              {balance.tokenId == null &&
                balance.decimals === null &&
                ' (base units)'}{' '}
              · Chain {balance.chainId}
            </p>
          ))
        ) : (
          <p>No observed balances. Fund a ready wallet before sending.</p>
        )}
      </section>
      {funding && !asset?.funding && (
        <section className="card">
          <h2>Saved Funding Request</h2>
          <p>
            Funding {funding.state} · {funding.amount} USD.{' '}
            {funding.recoveryNote}
            {funding.transactionHash && (
              <>
                {' '}
                Funding Transaction <code>{funding.transactionHash}</code>
              </>
            )}
          </p>
        </section>
      )}
      <section className="card" id="sandbox-send">
        <h2>Fund And Send</h2>
        <p>
          Use test assets only. Funding uses the registered sandbox conversion
          partner and your member-owned wallet.
        </p>
        <label>
          Eligible Asset
          <select
            value={assetId}
            disabled={busy || frozen}
            onChange={(event) => {
              setAssetId(event.target.value);
              reviewAttempt.current = undefined;
              fundingAttempt.current = undefined;
            }}
          >
            <option value="">Choose An Asset</option>
            {catalog?.assets.map((asset) => (
              <option key={asset.id} value={asset.id}>
                {asset.symbol} · {asset.chainName} · {asset.decimals} decimals
              </option>
            ))}
          </select>
        </label>
        <label>
          My Ready Wallet
          <select
            value={walletId}
            disabled={busy || frozen}
            onChange={(event) => {
              setWalletId(event.target.value);
              reviewAttempt.current = undefined;
              fundingAttempt.current = undefined;
            }}
          >
            <option value="">Choose My Wallet</option>
            {eligible.map((wallet) => (
              <option key={wallet.id} value={wallet.id}>
                {wallet.address} · {wallet.chainId}
              </option>
            ))}
          </select>
        </label>
        {asset?.funding && (
          <div className="sandbox-funding">
            <label>
              Sandbox Funding Amount (USD)
              <input
                value={fundAmount}
                inputMode="decimal"
                disabled={busy || !!fundingAttempt.current}
                onChange={(event) => setFundAmount(event.target.value)}
              />
            </label>
            <button
              disabled={
                busy ||
                !walletId ||
                !workspace?.consentsCurrent ||
                (funding?.state === 'unknown' && !funding.canRecover)
              }
              onClick={() => void fund()}
            >
              {funding?.state === 'unknown'
                ? funding.canRecover
                  ? 'Recover Same Funding Request'
                  : 'Funding Remains Fenced'
                : 'Request Sandbox Funding'}
            </button>
            {funding && (
              <p role="status">
                Funding {funding.state} · {funding.amount} USD · Fee{' '}
                {funding.fee ?? 'Pending'} ·{' '}
                {funding.stablecoinAmount ?? 'Pending'} {funding.symbol}.{' '}
                {funding.failureCode} {funding.recoveryNote}
                {funding.transactionHash && (
                  <>
                    {' '}
                    Funding Transaction <code>{funding.transactionHash}</code>
                  </>
                )}
              </p>
            )}
            {funding && ['settled', 'failed'].includes(funding.state) && (
              <button
                className="secondary"
                onClick={() => {
                  fundingAttempt.current = undefined;
                  setFunding(undefined);
                }}
              >
                Start Another Funding Request
              </button>
            )}
          </div>
        )}
        <label>
          Recipient Wallet Address
          <input
            id="sandbox-recipient"
            value={recipient}
            autoComplete="off"
            spellCheck={false}
            disabled={busy || !!review}
            onChange={(event) => {
              setRecipient(event.target.value);
              reviewAttempt.current = undefined;
            }}
            placeholder="0x…"
          />
        </label>
        <label>
          Amount ({asset?.symbol ?? 'Asset'})
          <input
            value={amount}
            inputMode="decimal"
            disabled={busy || !!review}
            onChange={(event) => {
              setAmount(event.target.value);
              reviewAttempt.current = undefined;
            }}
          />
        </label>
        <label>
          Memo (Optional)
          <input
            value={memo}
            maxLength={140}
            disabled={busy || !!review}
            onChange={(event) => {
              setMemo(event.target.value);
              reviewAttempt.current = undefined;
            }}
          />
        </label>
        {!catalog?.assets.length && (
          <p>
            No certified sandbox assets are available. Verify workspace catalog
            and permissions.
          </p>
        )}
      </section>
      {review && (
        <section className="card" id="sandbox-review">
          <h2>Exact Payment Review</h2>
          <p>{review.recoveryNote}</p>
          <dl>
            <dt>Recipient</dt>
            <dd className="sandbox-address">{review.review.recipient}</dd>
            <dt>Amount</dt>
            <dd>
              {review.review.amount} {review.review.symbol}
            </dd>
            <dt>Network</dt>
            <dd>{review.review.network}</dd>
            <dt>Estimated Fee</dt>
            <dd>{review.review.estimated_fee} (advisory)</dd>
            <dt>Review Expiry</dt>
            <dd>{new Date(review.expiresAt).toLocaleString()}</dd>
            <dt>Creation State</dt>
            <dd>{review.stage}</dd>
          </dl>
          {review.payment && (
            <>
              <h3>Authoritative Payment</h3>
              <dl>
                <dt>Status</dt>
                <dd role="status">{review.payment.status}</dd>
                <dt>Gross Amount</dt>
                <dd>
                  {review.payment.amount} {review.payment.symbol}
                </dd>
                <dt>Net Amount</dt>
                <dd>
                  {review.payment.netAmount} {review.payment.symbol}
                </dd>
                <dt>Fee</dt>
                <dd>
                  {review.payment.fee} {review.payment.symbol}
                </dd>
                {review.payment.failureCode && (
                  <>
                    <dt>Failure</dt>
                    <dd>
                      {review.payment.failureDetail ??
                        review.payment.failureCode}
                    </dd>
                  </>
                )}
              </dl>
              <p>
                {review.payment.status === 'confirmed'
                  ? 'This exact payment is confirmed.'
                  : 'This payment is not confirmed. Authorization, a signature and settlement remain separate.'}
              </p>
              <button
                className="secondary"
                onClick={() => void detail(review.payment!.id)}
              >
                View Payment Receipt
              </button>
              {review.payment.canCancel && (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => void cancel()}
                >
                  Cancel Existing Payment
                </button>
              )}
            </>
          )}
          {!review.payment && review.stage !== 'review' && (
            <p>
              The creation outcome is unresolved. Recover this exact saved
              review and key; do not start a replacement.
            </p>
          )}
        </section>
      )}
      <section
        className="card sandbox-actions"
        aria-label="Wallet Continuation"
      >
        {!review ? (
          <button
            disabled={
              busy ||
              !workspace?.consentsCurrent ||
              !walletReady ||
              !assetId ||
              !walletId ||
              !recipient ||
              !amount
            }
            onClick={() => void saveReview()}
          >
            Save Exact Review
          </button>
        ) : !review.payment ? (
          <>
            <button
              disabled={busy || !review.canPrepare}
              id="sandbox-prepare"
              onClick={() => void prepare()}
            >
              {!review.canPrepare
                ? 'Creation Remains Fenced'
                : review.stage === 'unknown' || review.stage === 'creating'
                  ? 'Recover Same Payment Creation'
                  : 'Create Reviewed Payment'}
            </button>
            {review.stage === 'review' && (
              <button className="secondary" disabled={busy} onClick={edit}>
                Edit Before Creation
              </button>
            )}
          </>
        ) : (
          <>
            {review.payment.canContinue && (
              <>
                <button
                  disabled={busy || !workspace?.actionEnabled}
                  id="sandbox-authorize"
                  aria-describedby="sandbox-authorization-guidance"
                  onClick={() => void authorize()}
                >
                  Authorize And Sign This Payment
                </button>
                <p id="sandbox-authorization-guidance">
                  Follow your identity provider’s verification prompt. Choose
                  your passkey if your workspace requires one for payments.
                </p>
              </>
            )}
            {['confirmed', 'blocked', 'failed', 'cancelled'].includes(
              review.payment.status,
            ) && (
              <button id="sandbox-new-payment" disabled={busy} onClick={edit}>
                Start A New Payment
              </button>
            )}
          </>
        )}
        {recoverAuthorization && (
          <button disabled={busy} onClick={() => void recover()}>
            Recover Saved Authorization
          </button>
        )}
      </section>
      <section className="card">
        <h2>Incoming And Outgoing Activity</h2>
        {workspace?.unavailable?.includes('activity') ? (
          <p role="status">
            Activity is temporarily unavailable. Use Refresh Wallet Status to
            check again.
          </p>
        ) : workspace?.activity.length ? (
          workspace.activity.map((item) => (
            <div className="saved-row" key={item.id}>
              <p>
                {item.direction === 'received' ? 'Received' : 'Sent'}{' '}
                {item.amount} {item.symbol} · {item.status}
              </p>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => void detail(item.id)}
              >
                View Details
              </button>
            </div>
          ))
        ) : (
          <p>No member activity yet.</p>
        )}
      </section>
      {workspace?.nextCursor && (
        <button
          className="secondary"
          disabled={busy}
          onClick={() => void loadMore()}
        >
          Load More Activity
        </button>
      )}
      <InformationDialog
        open={!!receipt}
        title="Payment Receipt"
        onClose={() => setReceipt(undefined)}
      >
        {receipt && (
          <>
            <p>
              {receipt.status === 'confirmed'
                ? 'Confirmed payment'
                : 'Unconfirmed payment'}{' '}
              · {receipt.recoveryState}
            </p>
            <dl>
              <dt>Payment</dt>
              <dd className="sandbox-address">{receipt.id}</dd>
              <dt>Recipient</dt>
              <dd className="sandbox-address">{receipt.recipientAddress}</dd>
              <dt>Gross / Net / Fee</dt>
              <dd>
                {receipt.amount} / {receipt.netAmount} / {receipt.fee}{' '}
                {receipt.symbol}
              </dd>
              <dt>Transaction</dt>
              <dd className="sandbox-address">
                {receipt.transactionHash ?? 'Not available'}
              </dd>
              <dt>Failure</dt>
              <dd>{receipt.failureCode ?? 'None reported'}</dd>
              {receipt.failureDetail && (
                <>
                  <dt>Failure Detail</dt>
                  <dd>{receipt.failureDetail}</dd>
                </>
              )}
            </dl>
            <p>
              Refresh the existing payment for changes. This receipt never
              retries a mutation.
            </p>
          </>
        )}
      </InformationDialog>
    </div>
  );
}
