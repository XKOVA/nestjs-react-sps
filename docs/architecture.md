# Architecture

The starter has two entry points. `npm start` serves the synthetic preview. `npm run start:sandbox` serves real member sign-in, wallets and payments against your provider and XKOVA sandbox. In both, NestJS serves the built React app and `/api` from one loopback HTTPS origin. The browser checks every response against shared Zod schemas and imports no server SDK or backend code.

## Contents

- [Overview](#overview)
- [Preview Request Paths](#preview-request-paths)
- [Shared Foundations](#shared-foundations)
- [Sandbox Entry](#sandbox-entry)
- [Adding Another Integration](#adding-another-integration)

## Overview

```mermaid
flowchart LR
  Browser[React app] -->|Cookie and CSRF| Preview[NestJS preview]
  Preview --> Fixtures[In-memory synthetic data]
  Browser -->|Cookie and CSRF| Sandbox[NestJS sandbox server]
  Sandbox --> OIDC[OIDC adapter]
  OIDC --> IdP[Your identity provider]
  Sandbox --> SDK[XKOVA server SDK]
  SDK --> API[XKOVA API]
  Sandbox --> Stores[Encrypted PostgreSQL stores]
```

## Preview Request Paths

1. `apps/api/src/main.ts` validates configuration and reads the TLS files. `app.ts` builds only preview controllers and services. No outside client is created.
2. `POST /api/preview/login` picks synthetic Alice or Bob after an exact Origin check. The SDK cookie and CSRF helpers set an opaque Secure, HttpOnly, SameSite=Strict cookie. This is not real sign-in. Strict schemas reject account-holder IDs sent by the browser.
3. `GET /api/wallets` returns the session's synthetic wallet. `POST /api/funding` checks exact base units, per-request and per-run limits and an idempotency key, then records one pending operation.
4. `POST /api/payments/review` freezes the owner, recipient, amount, fee, network, asset, outcome and expiry into a digest. `/api/preview/authorize` checks the owner, digest, expiry and funds again and reserves one operation. Changing the input with the same idempotency key is a conflict. Editing creates a new review.
5. `/api/operations/:id` and `/api/activity` check sender or recipient before returning data. A local clock settles each outcome once. Only `confirmed` changes balances. Pending, review and unknown payments keep their hold; blocked and failed release it.
6. React polls an operation with backoff and a deadline. A timeout stays unresolved, not failed. Sign-out revokes the session. A restart clears all sessions and data.

Six-decimal `DEMO_USDC`, `Preview network`, the 0.25 fee and the funding limits are teaching values, not XKOVA catalog or fee values.

## Shared Foundations

`apps/api/src/auth/oidc.ts` uses openid-client with a fixed HTTPS issuer, client and callback, a confidential code exchange, S256 PKCE and a nonce. Signature checks are on and tested with signed and invalid tokens. Subjects are kept exactly as issued, per provider. Email never links members. See [other OIDC providers](providers/oidc.md) for the full list of checks.

`apps/api/src/persistence/helper-store.ts` implements the SDK's session, authorization transaction and proof exchange store interfaces. Records are encrypted with AES-256-GCM, random IVs and a binding to their namespace and reference. PostgreSQL advisory locks coordinate replicas, including for records that do not exist yet. Each checkpoint commits on its own, so a saved proof survives a later failure in the same callback. A deleted record cannot be brought back by a later replace.

`apps/api/src/webhooks/inbox.ts` verifies the raw body with the SDK, then saves an encrypted record deduplicated by scope and event ID. Workers claim records with `FOR UPDATE SKIP LOCKED` and roll back on failure. Reconciliation reads the current state; it never applies balance changes from the event.

## Sandbox Entry

`apps/api/src/sandbox/main.ts` validates hosting settings and serves a separate `sandbox.html` app. It refuses to start in preview mode or with missing settings, and never imports preview data. The [sandbox setup guide](live-integration.md) has the full code map.

- `member-auth.ts` handles sign-in, enrollment, sessions and fresh authorization. Each flow uses its own HttpOnly SameSite=Lax cookie and the SDK's state, PKCE and nonce. It records the start of each code exchange and stores an encrypted subject hash in the session. Only a verified fresh proof reaches `completeMemberAction`. Sign-out revokes the session and later requests are refused.
- `product.ts` loads the member's resources per request and uses `resolveActionIntents` with encrypted storage. Payment and funding work is recorded per member identity before the first request to XKOVA. Wallet and bank context ownership are checked separately. Eligible assets and precision come from the public chain and workspace token APIs. Preparing and authorizing a payment are separate user actions, and the payment's fees must match the shown digest before signing.
- `events.ts` handles optional signed payment events. It verifies the raw body, saves before acknowledging and ignores financial values in the payload. Pages always read the API.
- `apps/web/src/app/SandboxApp.tsx` and `SandboxProduct.tsx` are the sandbox interface. The enrollment record must match the session's account holder before a cookie is issued.

Unresolved payment and funding records are kept per member identity (tenant, workspace, application, issuer, audience, provider namespace and subject hash), not per session. They survive sign-out and cleanup. See [work that survives sign-out](live-integration.md#work-that-survives-sign-out).

## Adding Another Integration

Check the public operation and exact SDK version first. Enroll members through the application, issuer and subject binding. Use `beginAuthorization`, then the OIDC adapter, then `completeAuthorizationCallback` with durable stores, and load request-scoped resources with `resolveResources`. Keep refresh and sign-out under the SDK locks. Register only callbacks the code serves. Test sign-in, wallet, fresh authorization, signing and settlement separately before you describe a capability as working.

The [walkthrough guide](experience.md) covers the preview interface.
