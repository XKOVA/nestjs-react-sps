# SDK Usage

Covers Member Wallet and SPS Payments. All runtime XKOVA business operations use public SDK methods. The reviewed source contains no direct platform API fetch and no generic SDK HTTP request escape hatch.

## Versions and Released Changes

The API pins `@xkova/sdk@0.1.0-alpha.19` and the frontend pins `@xkova/browser@0.1.0-alpha.18`, both exact. The lockfile records the published npm integrity for each.

The frontend uses the browser package only for `createMemberActionReference()`. Its custom BFF returns strict application projections. The browser SDK's default business routes and outcome DTOs do not match those projections.

SDK features this starter adopts:

- **Per-chain wallet readiness.** `self.walletReadiness()` returns `chains`, one entry per wallet and chain. The aggregate `status` reads `provisioning` while monitoring on any one chain lags. The BFF projects the member's own entries (`walletChains` on the workspace, `wallet.chains` on readiness) in [`sandbox/readiness.ts`](../apps/api/src/sandbox/readiness.ts). The payment review checks the selected asset chain's entry for the chosen wallet, and the UI enables Save Exact Review from that same entry. A lagging chain never blocks a ready one. [Wallet readiness](https://docs.xkova.com/wallets.html)
- **`wallet_monitoring_not_ready`.** An action can still be refused with HTTP 503 and Retry-After when monitoring falls behind after a ready read. [`sandbox/errors.ts`](../apps/api/src/sandbox/errors.ts) answers 503 `WALLET_MONITORING_NOT_READY`, forwards a well-formed Retry-After and never retries. The browser re-reads readiness (a read) and the member acts again. A saved payment creation keeps its original idempotency identity through explicit recovery.
- **Member session end.** `isUpstreamSessionFailure` and session validation use the SDK's `isXKOVAMemberSessionTerminalError`, which covers `XKOVAMemberSessionEndedError`. The application cookie and the expiry shown to the member are capped at the XKOVA session expiry. [Session lifetime](https://docs.xkova.com/embedded-member.html)
- **Refresh ceiling.** The SDK writes `refreshCeilingExpiresAt` on the stored session when a refresh did not move the expiry. The PostgreSQL store keeps each record as one encrypted envelope, so the field persists with no schema change or migration. The starter skips refresh while that ceiling holds and keeps it aligned when exact-session validation moves the expiry without extending it.
- **Payment typing and failure detail.** Quote, simulate and create now type `gross_amount` as optional beside opt-in `net_amount`. The starter keeps sending `gross_amount`. Receipts and the authoritative payment card show the platform's `failure_reason_detail`, bounded to 500 characters and never parsed.

Not adopted (opt-in, not used by this starter): embedded and in-page presentations (`beginMemberAction({ presentation })`, `@xkova/browser/drawer`, `@xkova/browser/in-page`, in-page passkey and sign-in methods); operation step plans (`includeStepPlan`, `include: ['step_plan']`); `net_amount`; and `notify_recipient` payment notices. The member payment flow keeps the redirect presentation. Contacts, claims and tokenization reads are not used.

## Code Paths

| Server File                                                        | SDK Integration                                                                                                               |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| [`sandbox/member-auth.ts`](../apps/api/src/sandbox/member-auth.ts) | Confidential login, external enrollment, session refresh/logout, exact member actions and registration checks                 |
| [`sandbox/product.ts`](../apps/api/src/sandbox/product.ts)         | Chain/assets, canonical member wallets, consents, quotes, durable action intents, payments, cancellation/recovery and funding |
| [`sandbox/events.ts`](../apps/api/src/sandbox/events.ts)           | Raw webhook verification and authoritative payment reconciliation                                                             |
| [`sandbox/app.ts`](../apps/api/src/sandbox/app.ts)                 | Member-scoped profile, wallet, readiness and balance routes                                                                   |
| [`sandbox/readiness.ts`](../apps/api/src/sandbox/readiness.ts)     | Owned per-chain wallet readiness projection                                                                                   |

Funding fences use the SDK's `isTerminal('FundingRequestState', state)`. Payment review, exact action-intent handling and the controlled signing return keep their existing authority and persistence checks.

The SDK's tenant workflows do not replace member fresh-action authorization or independent staff signing. These starters retain durable application work across user interactions and use the supported request-scoped resource clients for each step. Financial retry keys and authority bindings remain persisted.

## Transport Boundaries

Browser `fetch('/api/...')` calls reach this starter's own BFF. Confidential OIDC discovery, JWKS and token exchanges reach the selected Auth0/Cognito provider through `openid-client` and `jose`. Test-injected transports supply synthetic responses only.

XKOVA-hosted signing opens in the browser using a launch returned by the SDK or a saved hosted action ID. Member payment callbacks redirect through `GET /api/member-action/exchange` on the signing origin after `completeMemberAction()`. This is the public signing handoff. The BFF never redeems that signing session itself. [Member integration](https://docs.xkova.com/embedded-member.html)

## Verification

Focused tests cover unresolved work, SDK status handling and authority boundaries. Live provider/signing/settlement checks are [optional](optional-live-testing.md) and change-based.

Before an SDK upgrade, compare the installed public declarations, resource implementations and lockfile with the intended published release. Recheck this map and the relevant local tests. [SDK overview](https://docs.xkova.com/sdk-overview.html), [SDK workflows](https://docs.xkova.com/sdk-workflows.html)

## Existing Member Callback Binding

The server SDK invokes the supplied `ensureMemberEnrollment` hook for every pending OIDC callback after durable proof staging, including an idempotent enrollment result with `created: false`. The starter retains the exact callback’s application/version, namespace, account holder and verified external-subject hash. An identical completed callback returns its original session and reuses that checkpoint without another provider code exchange or enrollment call. The SDK’s opaque `providerSubject` is never parsed or hashed to infer the external subject.

SPS additionally retains that external-subject hash in encrypted application session data for their later fresh OIDC actions.

The callback regressions use real local HTTP/PostgreSQL and signed synthetic OIDC. They cover existing membership, completed retry, a response discarded after the real BFF commit, restart and exact SDK session cleanup without a delivered application cookie. These tests do not establish hosted-provider or signing compatibility.
