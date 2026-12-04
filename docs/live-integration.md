# Sandbox Member Integration

The normal `npm start` entry serves synthetic preview. The separate **`npm run start:sandbox`** entry serves the real confidential member BFF and its own React interface. It is an experimental sandbox wallet/payment composition. Verify wallet admission, assurance, signatures and settlement in your own sandbox; live tests are [optional](optional-live-testing.md). Local HTTP/session composition is tested with PostgreSQL and signed OIDC doubles through `npm run test:db`.

`apps/api/src/sandbox/config.ts` validates server-only provider configuration. `member-auth.ts` composes public SDK alpha.19 authorization transactions, staged-proof verification, external enrollment, encrypted PostgreSQL sessions, exact-session refresh/logout and canonical provisioning. `app.ts` defines the isolated NestJS composition and member-scoped reads. It creates no preview service and grants no staff authority. `product.ts` composes the real member funding/payment APIs; `events.ts` optionally ingests signed payment hints and reconciles current state. `sandbox/main.ts` connects them to a loopback HTTPS listener and the separately built `sandbox.html` frontend. The preview entry remains independent. Local composition/recovery tests exercise the actual NestJS routes and released helper.

The intended configuration uses `DATABASE_URL`, `OIDC_CONFIG_FILE`, `RECORD_ENCRYPTION_KEY`, `CSRF_SECRET`, exact `XKOVA_WORKSPACE_ID`, and `XKOVA_API_URL=https://sandbox-api.xkova.com` (another installation needs `XKOVA_ALLOWED_API_ORIGINS`; see below). The private provider file contains one or two entries: `id` (`auth0`/`cognito`), exact `issuer`, returned `providerNamespace`, `clientId`, confidential `clientSecret`, `jwksUri`, XKOVA `applicationId`, `publishableKey`, sandbox `apiKey`, and final `applicationConfigVersion`. All remain backend-only; no real file belongs in public source. Exact origin/callback must be registered and read back before initialization. Login callback targets are `/api/auth/auth0/callback` and `/api/auth/cognito/callback`. Each provider may also set the optional, nonsecret routing choice `actionCallbackMode`:

| Mode                                 | Login Callback                  | Fresh-Action Callback              |
| ------------------------------------ | ------------------------------- | ---------------------------------- |
| `dedicated` (also used when omitted) | `/api/auth/{provider}/callback` | `/api/actions/{provider}/callback` |
| `shared-login`                       | `/api/auth/{provider}/callback` | The same exact login callback      |

Register every enabled callback on the configured HTTPS origin at both the confidential provider client and the corresponding XKOVA application with redirect purpose `authorization_result`. Startup verifies the selected login/action URI, including when both use one registration. Preserve other application settings and existing callbacks. Shared mode can reuse an existing login callback; it requires no Auth0 Management API token at runtime. It does not create or change provider/XKOVA registrations.

If your Auth0 application needs to direct fresh authorization to a specific
registered database connection, set the optional `actionConnection` to its
exact Auth0 connection **name**. The server adds it only to fresh Auth0
authorization requests. Ordinary sign-in and Cognito are unaffected. This
selects the connection and does not replace fresh passkey proof, issuer,
subject, state, nonce, PKCE or callback checks.

For passkey-protected actions, verify the normal hosted flow with an enrolled
passkey in the reviewer's own browser before handing off the starter. Ordinary
password sign-in can establish the member session. Payment approval requires
a fresh passkey assertion when the action policy requires `phr`. If the
provider only offers password sign-in, verify the registered connection's
passkey and Universal Login settings before retrying the same saved payment.

In shared mode, `completeCallback` dispatches only from the matching browser flow cookie and exactly one encrypted login/action record for that state. A query parameter cannot select the purpose. Missing, conflicting or cross-provider bindings fail before provider exchange. Login and fresh action keep their separate nonce/PKCE transactions, cookies, exact subject checks and session/resource authority. The action response never creates a login session. Select the mode before starting new flows; do not rewrite or migrate pending callbacks or erase financial recovery fences to change modes. Existing staged-proof recovery continues to use the original exact callback. Let old flows finish or expire under their original configuration before changing it.

Enrollment runs only after a durable provider-proof checkpoint. Recovery revalidates the signed ID token's issuer, audience, nonce, subject, time, authorized party and token use before the enrollment RPC. It uses the helper's stable enrollment idempotency key and exact configuration version. Distinct provider subjects never link by email. The encrypted short-lived enrollment checkpoint pins application ID/version, provider namespace and subject hash; the established session must match its account holder before any cookie is issued. Verified standard authentication metadata stays encrypted server-side and grants no action authority. One-time provider codes cannot be retried before their proof was durably staged.

The BFF records that provider-code exchange has started before calling its token endpoint. If its response is lost before a proof was durably staged, an identical callback cannot redeem that one-use code again; the user must deliberately start a fresh login. If a staged proof exists, recovery reuses it across application restart with the same enrollment operation identity. Generic infrastructure/verification exceptions preserve the browser flow binding. Only a helper-declared terminal failure clears the flow cookie. Provider rejection uses that terminal path without returning provider error details to the browser.

Wallet list and readiness routes share an ownership check and safe projection. Both reject an upstream wallet bound to another account. Body-parser errors return bounded safe JSON messages without echoing input. Constructor/factory transport injection is for trusted test code; configuration files and HTTP requests cannot choose a transport or activate a fixture fallback.

`tests/integration/sandbox-bff.test.ts` uses real PostgreSQL and the actual HTTP composition with `tests/fixtures/oidc-upstream.ts`, which generates RSA-signed synthetic proofs and rejects every unexpected request/origin. It covers post-staging enrollment loss and restart recovery, pre-staging code-consumption loss, identical-subject separation between issuers, nonce rejection, terminal provider cancellation, workspace mismatch, cookie flags, CSRF/origin checks, stable provisioning identity, refresh/exact logout/replay denial, encrypted records, foreign-wallet readiness, malformed JSON and size limits. These tests do not contact hosted Auth0, Cognito or XKOVA.

Hosted deployments additionally need bounded distributed request limits. The product source uses the published member-bound funding, immutable-review, action and recovery operations. A login-age parameter is not certified fresh-action assurance. Workforce/Console sessions must never be substituted for a member, nor a member for institution staff.

## Run Your Own Sandbox Member Interface

1. Follow [Console setup](setup-xkova-console.md) and the [Auth0](providers/auth0.md) or [Cognito](providers/cognito.md) recipe. Use a separate XKOVA application for each issuer/client. Retain the returned provider namespace, publishable key and final configuration version after all allowlist changes.
2. Choose the callback mode. Register `https://localhost:5443` and the exact callbacks from the table above at both the provider and XKOVA application. Shared mode uses only `/api/auth/{provider}/callback` for both purposes. The origin may use another unused loopback port if every setting matches. Never stop an operator preview to free a port.
3. Create a dedicated PostgreSQL database and run `npm run db:migrate` with its `DATABASE_URL`. Generate independent encryption/CSRF secrets inside private runtime storage. Protect provider JSON and environment files with directory mode `0700` and file mode `0600`; exclude them from Git.
4. Build with `npm run build`. Set all sandbox variables in [configuration](configuration.md), then run `npm run start:sandbox` from a shell that explicitly loads your private environment. For a private Node environment file, the equivalent direct command is `node --env-file=/ABSOLUTE/PRIVATE/sandbox.env apps/api/dist/sandbox/main.js`. The application never loads a `.env` file implicitly.
5. Open the exact origin, select your provider and authenticate on its genuine hosted page. Accept the required current policies, complete required verification, wake canonical provisioning and refresh readiness. Select an eligible certified sandbox asset and your ready wallet. Request sandbox funding (maximum 100.00 USD), wait for authoritative settled funding and observed balance, enter the recipient address and exact decimal amount, and save the review. Create the reviewed payment, inspect authoritative gross/net/fees, then explicitly authorize it. Complete fresh provider proof and the controlled wallet signing page. Return to the saved review and read the same payment until confirmed, held, blocked, failed or unresolved. A receipt or redirect never implies settlement. Refresh/sign out when done.

The provider file is a JSON array with the following shape. Every value is a placeholder and must be replaced using your own reviewed resources:

```json
[
  {
    "id": "auth0",
    "actionCallbackMode": "dedicated",
    "issuer": "https://YOUR_TENANT.us.auth0.com/",
    "providerNamespace": "RETURNED_PROVIDER_NAMESPACE",
    "clientId": "YOUR_CONFIDENTIAL_CLIENT_ID",
    "clientSecret": "PRIVATE_CLIENT_SECRET",
    "jwksUri": "https://YOUR_TENANT.us.auth0.com/.well-known/jwks.json",
    "applicationId": "00000000-0000-4000-8000-000000000001",
    "publishableKey": "YOUR_APPLICATION_PUBLISHABLE_KEY",
    "apiKey": "xkv_test_REPLACE_WITH_PRIVATE_SANDBOX_KEY",
    "applicationConfigVersion": 1
  }
]
```

Cognito uses the pool issuer, discovered JWKS and client ID; its hosted domain is distinct from its issuer. All provider records must resolve to the same configured workspace. Startup reads public registration/allowlists and fails if the pin differs. A changed allowlist can advance configuration version: review the actual changes and update the local pin deliberately. Never silently adopt an unexpected trust change.

The browser receives an opaque `__Host-` cookie, safe projections and a session-bound CSRF value held only in memory. Callback code/proof/refresh material never enters frontend storage. Recoverable callback failures offer an explicit retry of staged proof; a lost code response without a proof checkpoint needs a fresh deliberate sign-in. No error falls back to preview actors.

## Test Boundaries

`npm test` tests signed provider doubles; `npm run test:db` runs actual NestJS/SDK/PostgreSQL callback/session tests. `tests/e2e/member-interface.spec.ts` intercepts API projections solely to exercise frontend behavior: it proves neither a real BFF nor provider acceptance. Optional hosted-provider results should name the exact commit, dependencies, environment and capabilities exercised. The web workspace pins public browser alpha.18 for its documented review-reference generator. The browser does not import its wallet module or receive raw provider bootstrap credentials. [Published integration guide](https://docs.xkova.com/embedded-member.html)

For a focused shared-callback regression, run `npm run test:db -- tests/integration/sandbox-bff.test.ts -t 'shared callback|requests genuine fresh authorization|never exchanges fresh authority'`. The existing runner forwards Vitest filters, creates its own isolated PostgreSQL container and stops only that container. Filtered-out tests are skipped, not passed; hosted provider, genuine wallet and settlement acceptance still require separate opted-in runs.

## Another XKOVA Installation

By default the backend accepts only `XKOVA_API_URL=https://sandbox-api.xkova.com`. For another XKOVA installation your XKOVA contact gives you, set server-only `XKOVA_ALLOWED_API_ORIGINS` to a comma-separated list of exact `https://` origins (no path, trailing slash, wildcard or IP address) and point `XKOVA_API_URL` at one of them. Startup rejects malformed entries and any `XKOVA_API_URL` outside the combined allowlist; a manually appended `/v1` is also rejected. The browser learns the validated origin from the server runtime projection. Hosted signing uses the `signingUrl` returned by the SDK, so this starter needs no separate signing-origin setting.

## Product Authority And Recovery

The backend selects `account_holder_id` from the verified application session. A browser supplies only its own listed wallet ID, a certified catalog asset, recipient address and decimal text. Both wallet ownership and chain/readiness are rechecked. Catalog precision drives integer base units; test EVM chains, fungible rails eligibility and current direct-send certification are required. Funding supports catalog-marked sandbox-ramp `dUSDC`, derives bank context from the same member, and always uses that member's ready destination. Circle assets requiring a separate issuer faucet are not relabeled as demo-ramp assets.

Public EVM catalog and wallet references use canonical decimal strings such as `43113`; see [the chain descriptor](https://docs.xkova.com/networks.html#the-chain-descriptor). Catalog eligibility requires a positive safe integer reference and exact chain UUID/reference matching. Funding converts that selected reference directly to numeric `chain.chain_id` and requires the chosen owned wallet's reference to match exactly. No prefix rewriting, implicit chain substitution or retained-operation migration occurs.

`resolveActionIntents` freezes the payment and advisory quote without creating money movement. Explicit prepare uses its one durable idempotency key. Creation loss moves the stable financial index to unknown and fences another payment review; explicit recovery calls prepare for the identical reference/key. The created payment's authoritative fees/net amount are shown separately and hashed with its immutable intent; fresh authorization requires the displayed digest still to match. Editing a pre-creation review requires a deliberate new reference. Expired reviews never silently create a replacement. The financial index is keyed by verified tenant/workspace/application/issuer/audience/provider namespace/member and enrolled subject hash, independently of the login cookie. Configuration version is retained in the review metadata rather than resetting that identity scope. Logout, auth expiry and credential cleanup do not remove unresolved fences. Check activity and current resource state before separate work.

Fresh actions use server-pinned provider discovery plus the API-returned maximum age, ACR and AMR requirements. The BFF requests a fresh login, validates signed proof, nonce, issuer, audience, age, required assurance and the exact enrolled subject hash, then lets the public helper stage the proof. A consumed code without a staged proof cannot be redeemed again. Staged completion can recover deliberately after restart. The subject hash is encrypted in the exact application session; an older session missing it requires a deliberate fresh sign-in.

Member wallet signing uses the controlled signing surface. The BFF follows the public integration guide: construct `/api/member-action/exchange` relative to the helper's returned `signingUrl`, include the one-use result and stored same-origin return destination, and return HTTP 303 with no-store/no-referrer. The controlled surface owns the ephemeral browser wallet lifetime, exact canonical address/payload checks, abort/disposal and signature submission. This app does not recreate internal signing endpoints or expose an ordinary wallet credential route. The documented controlled HTTP handoff is the supported path used here; the published server SDK exports no helper for it. [Published member guide](https://docs.xkova.com/embedded-member.html)

Pending payments receive bounded, abortable read-only status polls for two minutes, then retain an explicit unresolved state and manual refresh. No polling, toast or tour retries mutations. Incoming/outgoing history is member-scoped and cursor-paginated; detail reads independently check payer/recipient ownership. Payer recovery/cancellation follows the public member recovery state. Receipts are read-only native dialogs with focus restoration.

## Optional Signed Payment Events

Set server-only `XKOVA_WEBHOOK_SECRET` to enable `POST /api/webhooks/xkova`. A local listener needs an independently approved reachable endpoint/proxy and an endpoint registered for this same sandbox workspace; neither is created automatically. Without the secret the route returns 404. The dedicated route accepts at most 64 KiB raw JSON, verifies `XKOVA-Webhook-Signature` before parsing and commits encrypted `(workspace,event_id)` deduplication before 202. It accepts versioned payment hints with sandbox environment (if present); it does not accept arbitrary resource URLs or principals.

A five-second, single-flight worker reads the current payment through the configured workspace API principal and stores an encrypted bounded observation. Reordered event payload status/amounts never update balances or override authoritative state. The UI continues to read current member APIs even if event delivery is unavailable. Each failed reconciliation increments a durable counter; after five failures the hint remains quarantined, unprocessed, for operator inspection. No automatic mutation or failed-job reset occurs. Inspect the current payment and deployment health before deliberately resetting only that local inbox row's attempt counter. `db:cleanup` retains unresolved/quarantined hints and removes processed events after seven days. Operational monitoring and hosted backup/key rotation remain separate deployment work.

## Financial Work Survives Authentication Expiry

Migration 002 allows explicit NULL retention only for encrypted non-authority financial current-work records. Session, proof and SDK authorization records retain their bounded expiry and are cleaned normally. One current-work index per exact identity retains its frozen safe request/review metadata, original-session hash and known resource IDs independently of authentication. It contains no old provider proof, wallet credential or application cookie. Keep its encryption key until unresolved work is authoritatively resolved. Automatic cleanup never drops an unresolved financial fence. The latest record is retained until a deliberate terminal-state replacement or an independently reviewed retention operation; it is not a general transaction ledger.

Unknown creation without a resource ID can be retried only through the originating current session and its unexpired SDK review/funding window, using the same retained request/key. A fresh login or expired window cannot replay an old create, regenerate its operation identity or silently replace it. The UI shows disabled fenced work and directs the member to current activity and supported operator reconciliation. No unsupported idempotency lookup is invented.

A known payment ID can be read and reconciled under a fresh session for the same exact verified identity. The public payment recovery operation determines whether it can continue or cancel. A new `beginMemberAction` then requests a genuinely fresh current-session authorization for that existing resource; no old SDK intent/session/proof is rebound. Authoritative terminal state can release the slot for a deliberate new review. A different subject, provider application, issuer or namespace cannot read that index or its funding reference. Tenant identity is read through the public `tenant.retrieve()` during registration preflight and included in scope; it is never browser-selected.
