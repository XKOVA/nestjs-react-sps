# SDK Usage

Every XKOVA operation in the sandbox server goes through a public SDK method. The source has no direct XKOVA API requests and no generic SDK HTTP call.

## Contents

- [Versions](#versions)
- [SDK Features Used](#sdk-features-used)
- [Not Used](#not-used)
- [Code Paths](#code-paths)
- [Network Requests](#network-requests)
- [Existing Member Callbacks](#existing-member-callbacks)
- [Upgrading the SDK](#upgrading-the-sdk)

## Versions

The API pins `@xkova/sdk@0.1.0-alpha.19` and the frontend pins `@xkova/browser@0.1.0-alpha.18`, both exact. The lockfile records the npm integrity of each.

The frontend uses the browser package only for `createMemberActionReference()`. The starter's own server returns its own response shapes, which differ from the browser SDK's default routes.

## SDK Features Used

- **Per-chain wallet readiness.** `self.walletReadiness()` returns `chains`, one entry per wallet and chain. The overall `status` reads `provisioning` while any one chain lags. [`sandbox/readiness.ts`](../apps/api/src/sandbox/readiness.ts) returns the member's own entries. The payment review and the **Save Exact Review** button use the selected asset chain's entry, so a lagging chain never blocks a ready one. Reference: [wallet readiness](https://docs.xkova.com/wallets.html)
- **`wallet_monitoring_not_ready`.** An action can still be refused with HTTP 503 and Retry-After. [`sandbox/errors.ts`](../apps/api/src/sandbox/errors.ts) returns 503 `WALLET_MONITORING_NOT_READY`, passes on a valid Retry-After and never retries. The browser re-reads readiness and the member acts again. A saved payment keeps its idempotency key through recovery.
- **Member session end.** Session checks use the SDK's `isXKOVAMemberSessionTerminalError`, which covers `XKOVAMemberSessionEndedError`. The cookie and the expiry shown to the member never pass the XKOVA session expiry. Reference: [session lifetime](https://docs.xkova.com/embedded-member.html)
- **Refresh ceiling.** The SDK sets `refreshCeilingExpiresAt` when a refresh did not move the expiry. Each session is one encrypted record, so the field is stored with no migration. The starter skips refresh while the ceiling holds.
- **Payment typing and failure detail.** Quote, simulate and create type `gross_amount` as optional; the starter still sends it. Receipts show `failure_reason_detail`, up to 500 characters, without parsing it.
- **Funding states.** Funding uses the SDK's `isTerminal('FundingRequestState', state)`.

## Not Used

Embedded and in-page presentations (`beginMemberAction({ presentation })`, `@xkova/browser/drawer`, `@xkova/browser/in-page`, in-page passkey and sign-in methods), operation step plans (`includeStepPlan`, `include: ['step_plan']`), `net_amount`, `notify_recipient`, contacts, claims and tokenization reads. Payments use the redirect presentation.

## Code Paths

| Server file                                                        | SDK use                                                                                   |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| [`sandbox/member-auth.ts`](../apps/api/src/sandbox/member-auth.ts) | Sign-in, enrollment, refresh, sign-out, fresh authorization and registration checks       |
| [`sandbox/product.ts`](../apps/api/src/sandbox/product.ts)         | Chains and assets, wallets, consents, quotes, action intents, payments, recovery, funding |
| [`sandbox/events.ts`](../apps/api/src/sandbox/events.ts)           | Webhook verification and payment reads                                                    |
| [`sandbox/app.ts`](../apps/api/src/sandbox/app.ts)                 | Member profile, wallet, readiness and balance routes                                      |
| [`sandbox/readiness.ts`](../apps/api/src/sandbox/readiness.ts)     | Per-chain wallet readiness for the member's own wallets                                   |

## Network Requests

The browser calls only this starter's `/api` routes. The server reaches your provider for discovery, JWKS and token exchange through `openid-client` and `jose`, and reaches XKOVA through the SDK. Tests replace both with synthetic responses.

The XKOVA signing page opens in the browser. After `completeMemberAction()`, the server redirects to `/api/member-action/exchange` on the signing page's origin. The server never redeems the signing session itself. Reference: [member integration](https://docs.xkova.com/embedded-member.html)

## Existing Member Callbacks

The SDK calls the `ensureMemberEnrollment` hook for every pending OIDC callback after the proof is saved, including when enrollment returns `created: false`. The starter stores the application and version, provider namespace, account holder and a hash of the verified subject. A repeated completed callback returns its original session without another code exchange or enrollment. The SDK's opaque `providerSubject` is never parsed. The subject hash is also stored in the encrypted session for later fresh authorization.

These cases run against real local HTTP and PostgreSQL with signed synthetic tokens. They do not show hosted provider or signing compatibility.

## Upgrading the SDK

Treat an SDK upgrade as a compatibility change. Compare the installed public declarations and the lockfile with the release, update this page and rerun the affected tests. References: [SDK overview](https://docs.xkova.com/sdk-overview.html), [SDK workflows](https://docs.xkova.com/sdk-workflows.html)
