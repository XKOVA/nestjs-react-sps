# Architecture

The default composition is **synthetic preview**; an explicit sandbox entry serves real member authentication and wallet/payment operations. NestJS serves built React and `/api` from one loopback HTTPS origin. The browser validates responses against shared Zod schemas. It imports no server SDK or backend code.

```mermaid
flowchart LR
  React -->|opaque cookie + CSRF| Nest[NestJS preview]
  Nest --> Fixtures[In-memory synthetic operations]
  Tests[Deterministic tests] --> OIDC[Confidential OIDC adapter]
  Tests --> SDK[Published member-BFF helper]
  SDK --> Stores[Encrypted PostgreSQL stores]
  SDK --> Double[Controlled upstream double]
```

## Runnable paths

1. `apps/api/src/main.ts` validates configuration and reads private TLS. `app.ts` composes **only** preview controllers/services. No upstream client is instantiated.
2. `POST /api/preview/login` selects synthetic Alice/Bob after an exact-Origin check. SDK cookie/CSRF helpers provide an opaque host-only Secure/HttpOnly/Strict cookie and session-bound mutation protection. This is not SSO. Browser-selected account-holder IDs are rejected by strict schemas.
3. `GET /api/wallets` derives the fixture wallet from the session. `POST /api/funding` validates exact base units, per-request/run caps and a member-scoped idempotency key, then records one pending operation.
4. `POST /api/payments/review` freezes owner, recipient, amount, fee, network/asset, fixture outcome and expiry into a digest. `/api/preview/authorize` rechecks owner/digest/expiry/available funds and reserves one synthetic operation. Changed input conflicts with an existing idempotency key. Editing creates a new review.
5. `/api/operations/:id` and `/api/activity` authorize sender/recipient scope before returning data. A local clock simulates outcomes once. Only synthetic `confirmed` changes fixture balances. Pending/review/unknown payments retain holds; blocked/failed release them.
6. React polls the existing operation with bounded backoff/cancellation/deadlines. Timeout stays unresolved, never definitive failure. Logout revokes the exact fixture session. Restart revokes all sessions and resets all fixtures.

Six-decimal `DEMO_USDC`, `Preview network`, the 0.25 fee and funding caps are teaching fixtures, not XKOVA catalog/fee guarantees. Review/unknown holds can be cleared by restarting the preview.

## Shared Integration Foundations

`auth/oidc.ts` uses openid-client with a pinned HTTPS issuer/client/callback, confidential code exchange, S256 PKCE and nonce. JWS checks are explicitly enabled and exercised with signed fixture tokens and invalid signatures/claims. SDK browser-flow cookie/state validation must precede this adapter. Subjects remain exact and provider-specific; email never links members.

`persistence/helper-store.ts` implements the published SDK session, authorization-transaction and proof-exchange store interfaces directly. AES-256-GCM uses random IVs and authenticated namespace/reference binding. Session retention follows application TTL so expired upstream sessions remain refreshable. PostgreSQL session advisory locks coordinate replicas including absent records; AsyncLocalStorage puts nested store operations on the locked connection. Each checkpoint commits independently, including when the enclosing callback later fails; rolling back staged proofs would break one-time-code recovery. Replacement cannot resurrect deleted rows. Tests exercise the real SDK's callback recovery/refresh/logout against PostgreSQL with controlled upstreams.

`webhooks/inbox.ts` verifies raw bytes using the SDK before an encrypted durable insert deduplicated by `(scope,event_id)`. Worker claims use `FOR UPDATE SKIP LOCKED`; failures roll back for recovery. Reconciliation must be idempotent authoritative reads, never balance deltas. The sandbox composition optionally enables the signed raw-body route and bounded worker described below. Actual remote registration/delivery remains unverified; contributor doubles do not complete live acceptance.

Preview is intentionally ephemeral. The sandbox member composition uses these stores; preview remains ephemeral. Sandbox member business services and durable action intents are implemented. Operational encryption-key management, distributed rate limits and hosted deployment remain unfinished. Sandbox startup verifies its exact registrations before listening; missing configuration fails closed.

## Adding the released integration

Verify the public operation and exact SDK version first. Enroll through the supported exact application/issuer/sub binding. Compose `beginAuthorization` → validated OIDC adapter → `completeAuthorizationCallback` with durable stores; resolve request-scoped resources via `resolveResources`. Keep refresh/exact logout under SDK locks. Register only implemented callback/action URLs. Never translate fixtures into undocumented financial calls. Run real provider, wallet, fresh-action, signing and settlement gates separately before advertising compatibility.

The [preview experience guide](experience.md) documents the presentation boundary and file map. The React guide derives next steps from validated server projections; role handoffs call the existing fixture login route. It cannot confer live authority or treat a UI click as confirmation.

## Explicit Sandbox Member Entry

`sandbox/main.ts` validates explicit hosting/configuration and serves a separate `sandbox.html` entry. Its `Bootstrap` rejects a preview runtime or failed configuration instead of importing fixtures. `SandboxApp` uses same-origin safe session/profile/existing-wallet routes, viewport notifications and a read-only session dialog. `SandboxProduct.tsx` now composes the wallet/funding/exact-review/fresh-authorization/result journey; staff authority remains separate. See [the complete code and setup map](live-integration.md). The encrypted enrollment checkpoint must agree with the session account holder before cookie issuance; browser-selected IDs or email cannot select a member.

## Member Product Paths

`product.ts` resolves public member resources per request and uses `resolveActionIntents` with encrypted PostgreSQL storage retained through the application session. Stable exact-identity indexes persist review/funding identity before the first mutation; unknown creation prevents replacement. Wallet and banking context ownership are independent server checks. Catalog eligibility and precision come from actual public chain/workspace-token APIs. Preparation and fresh authorization are separate user actions; authoritative payment fees/intent must match the displayed digest before launch.

`member-auth.ts` uses per-ceremony HttpOnly Lax cookies, helper-owned state/PKCE/nonce, a durable provider-exchange-start marker and encrypted subject-hash/assurance binding. Only exact validated fresh proof reaches `completeMemberAction`. The controlled signing exchange owns ephemeral wallet bootstrap and signing; ordinary member routes never expose it. Logout revokes the exact session and denies subsequent reads/actions.

`events.ts` is optional signed payment ingress and one-at-a-time authoritative reconciliation. It authenticates raw bytes before parsing, persists before acknowledgment and ignores payload financial state. Five failed reads quarantine a durable hint. Member pages always read authoritative APIs; no event cache grants resource authority. See [setup and recovery](live-integration.md).

Financial fences now use verified tenant/workspace/application/issuer/audience/provider-namespace/member/subject-hash ownership rather than the opaque application-session reference. Migration002 retains those non-authority records with explicit NULL expiry; SDK sessions/proofs/intents keep their original bounded contract. Only the originating live session/window can retry ambiguous creation; fresh exact identity can reconcile and freshly authorize known resources without rebinding old SDK intent/proof state. Unknown old creation remains fenced after logout, expiry and cleanup.
