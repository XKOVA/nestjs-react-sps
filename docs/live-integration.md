# Sandbox Setup

`npm run start:sandbox` starts the real member server and its own interface against your provider and your XKOVA sandbox. `npm start` serves only the synthetic preview. This page covers setup, the provider file, callbacks, sign-in recovery and how payments are kept safe across errors.

Status: Tested with Auth0 and Amazon Cognito in an XKOVA sandbox environment on Avalanche Fuji. Other chains and production are not tested.

## Contents

- [Run the Sandbox Interface](#run-the-sandbox-interface)
- [Provider File](#provider-file)
- [Callback Modes](#callback-modes)
- [Sign-In and Enrollment](#sign-in-and-enrollment)
- [Fresh Authorization and Signing](#fresh-authorization-and-signing)
- [Payments, Funding and Recovery](#payments-funding-and-recovery)
- [Work That Survives Sign-Out](#work-that-survives-sign-out)
- [Optional Signed Payment Events](#optional-signed-payment-events)
- [Another XKOVA Installation](#another-xkova-installation)
- [Code Map](#code-map)
- [Tests](#tests)

## Run the Sandbox Interface

1. Follow [Console setup](setup-xkova-console.md) and the [Auth0](providers/auth0.md), [Cognito](providers/cognito.md) or [other OIDC](providers/oidc.md) guide. Use a separate XKOVA application for each provider client. Keep the provider namespace, publishable key and configuration version returned after your last allowlist change.
2. Choose a [callback mode](#callback-modes). Register `https://localhost:5443` and the callbacks at the provider and at XKOVA. Another free loopback port works if every setting matches it.
3. Create a dedicated PostgreSQL database and run `npm run db:migrate` with its `DATABASE_URL`. Generate separate encryption and CSRF secrets. Store the provider file and environment file in a directory with mode `0700`, files with mode `0600`, outside Git.
4. Run `npm run build`. Set the variables in [configuration](configuration.md), then run `npm run start:sandbox` from a shell that loads your private environment. The equivalent direct command is `node --env-file=/ABSOLUTE/PRIVATE/sandbox.env apps/api/dist/sandbox/main.js`. The app never loads a `.env` file by itself.
5. Open the origin, choose your provider and sign in on its hosted page. Accept the current policies, complete any required verification, create the wallet and refresh until it is ready. Choose an eligible sandbox asset and your wallet. Request sandbox funds (up to 100.00 USD) and wait for the settled funding and balance. Enter the recipient address and exact amount, save the review, create the payment and check the gross amount, fees and net amount. Choose to authorize, complete the fresh provider sign-in and the XKOVA signing page, then return to the saved review. It shows the payment as confirmed, held, blocked, failed or unresolved. Sign out when done.

The server checks its provider and XKOVA registrations before it listens. If anything is missing or different, it stops without starting the preview.

## Provider File

`OIDC_CONFIG_FILE` points to a JSON array with one to three provider records, one per provider ID. Every value below is a placeholder.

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

| Field                      | Meaning                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------ |
| `id`                       | `auth0`, `cognito` or `oidc` (any other OIDC provider); sets the callback paths and button label |
| `actionCallbackMode`       | Optional, `dedicated` (default) or `shared-login`                                                |
| `actionConnection`         | Optional, Auth0 only: connection name used for fresh authorization                               |
| `issuer`                   | Exact issuer from the provider's discovery document                                              |
| `providerNamespace`        | Returned by XKOVA for this application                                                           |
| `clientId`, `clientSecret` | Confidential provider client; the client ID is the token audience                                |
| `jwksUri`                  | Exact `jwks_uri` from discovery                                                                  |
| `applicationId`            | XKOVA member authentication application ID                                                       |
| `publishableKey`           | XKOVA application selector; not a secret, but not authority either                               |
| `apiKey`                   | Sandbox API key, starts with `xkv_test_`; secret                                                 |
| `applicationConfigVersion` | XKOVA application configuration version after your last change                                   |

All records must belong to the workspace in `XKOVA_WORKSPACE_ID`. For Cognito, the issuer is the user pool issuer, not the managed login domain. Changing an allowlist can advance the configuration version. Review the change and update the version in the file yourself; the server does not accept a changed registration on its own.

## Callback Modes

| Mode                             | Sign-in callback                | Fresh authorization callback       |
| -------------------------------- | ------------------------------- | ---------------------------------- |
| `dedicated` (default when unset) | `/api/auth/{provider}/callback` | `/api/actions/{provider}/callback` |
| `shared-login`                   | `/api/auth/{provider}/callback` | The same sign-in callback          |

Register each callback in use on the HTTPS origin at the provider client and at the XKOVA application, with purpose `authorization_result`. Startup checks both, including when they are the same URL. The starter does not create or change registrations.

In shared mode, the server decides whether a callback is a sign-in or a fresh authorization from the browser's flow cookie and its stored record for that state. A query parameter cannot choose. Missing, conflicting or cross-provider records are rejected before the code is exchanged. A fresh authorization never creates a sign-in session.

Choose the mode before members start flows. If you change it, let pending flows finish or expire first. Recovery of a saved proof always uses the original callback.

## Sign-In and Enrollment

The SDK creates the state, nonce and PKCE values and stores them. After the provider redirects back, the server records that the code exchange has started, exchanges the code and checks the ID token (see [other OIDC providers](providers/oidc.md#id-token-checks) for the full list). It saves the verified proof before it enrolls the member with XKOVA.

Enrollment uses the SDK's stable idempotency key and the configured application version. The enrollment record pins the application, version, provider namespace and a hash of the subject. A cookie is issued only when the new session's account holder matches that record. Members with different subjects are never linked, including by email.

If the response is lost after the proof was saved, **Retry** reuses the saved proof, also after a restart. If it is lost before the proof was saved, the one-time code cannot be used again and the member must sign in again. A provider rejection clears the flow and does not show provider error details in the browser.

The browser receives an opaque `__Host-` HttpOnly cookie, safe projections and a session-bound CSRF value kept only in memory. Codes, proofs and refresh material never reach the browser.

The member session lasts as long as the provider's ID token, and never more than 60 minutes. See [troubleshooting](troubleshooting.md) for what happens when it ends.

## Fresh Authorization and Signing

XKOVA returns the action policy for the payment: maximum sign-in age and any required ACR and AMR values. The server sends the member to the provider with `prompt=login`, checks the new ID token, and confirms the subject matches the signed-in member. The SDK then saves the proof. A consumed code without a saved proof cannot be reused. A session created before the subject hash was stored needs a new sign-in.

If the policy requires a passkey (`phr`), a password sign-in is not enough. Set up passkeys at the provider and check the hosted flow with an enrolled passkey before handing the starter to others. With Auth0, `actionConnection` can direct fresh authorization to one connection; it does not change any check.

After a successful fresh authorization, the server redirects the browser to `/api/member-action/exchange` on the XKOVA signing page with the one-time result and a same-origin return address. The signing page handles the wallet and the signature. The starter never holds member keys and has no wallet credential route. The server SDK has no helper for this redirect, so the starter follows the [member integration guide](https://docs.xkova.com/embedded-member.html).

## Payments, Funding and Recovery

The server takes the account holder from the verified session. The browser sends only one of its own wallet IDs, an eligible asset, a recipient address and a decimal amount. The server checks wallet ownership and that chain's readiness, and converts the amount to integer base units using the asset's precision.

Funding works with sandbox ramp `dUSDC` marked in the catalog, up to 100.00 USD per request, and always pays into the member's own ready wallet. EVM chain references are decimal strings such as `43113`; see [the chain descriptor](https://docs.xkova.com/networks.html#the-chain-descriptor). The server does not substitute chains.

A review freezes the payment and quote without moving money. **Prepare** creates the payment with one saved idempotency key. If that response is lost, the review is marked unknown and no new review can start until it is recovered with the same key. The created payment's fees and net amount are shown and hashed with the intent. Authorization requires the shown values to still match. Editing a review before creation needs a new reference. An expired review is never replaced automatically.

Pending payments are re-read for two minutes, then show as unresolved with a manual refresh. Polling, notifications and the tour never retry a payment. Activity shows only the member's own incoming and outgoing payments, one page at a time.

## Work That Survives Sign-Out

Unresolved payments and funding requests are tracked per member identity (tenant, workspace, application, issuer, audience, provider namespace and subject hash), not per session. The record holds the saved request and known resource IDs, encrypted. It holds no proof, wallet credential or cookie. Sign-out, session expiry and cleanup do not remove it. Keep the encryption key until the work is resolved.

An unknown creation without a resource ID can be retried only from the original session while its review or funding window is open. After that, the controls stay disabled and the member is directed to activity and support. A payment with a known ID can be read again after a new sign-in by the same identity. Recovery, cancellation and a new fresh authorization then work on that payment. A different identity cannot see it.

## Optional Signed Payment Events

Set `XKOVA_WEBHOOK_SECRET`, `XKOVA_WEBHOOK_OBSERVER_API_KEY` and `XKOVA_WEBHOOK_TENANT_ID` together to enable `POST /api/webhooks/xkova`. Without them the route returns 404. You also need a reachable endpoint registered for the same sandbox workspace; the starter creates neither.

The route accepts up to 64 KiB of JSON, verifies `XKOVA-Webhook-Signature` over the raw body, and saves the event (deduplicated by workspace and event ID) before it returns 202. A worker reads the current payment every five seconds and stores the result. Event payloads never change balances or override the API. After five failed reads the event is set aside for review. `npm run db:cleanup` keeps unresolved events and removes processed events after seven days. See [webhook receipts](webhook-original-receipts.md).

## Another XKOVA Installation

By default the server accepts only `XKOVA_API_URL=https://sandbox-api.xkova.com`. For another installation your XKOVA contact gives you, set `XKOVA_ALLOWED_API_ORIGINS` to a comma-separated list of exact `https://` origins (no path, trailing slash, wildcard or IP address) and point `XKOVA_API_URL` at one of them. A trailing `/v1` is rejected. The signing page address comes from the SDK, so no separate setting is needed.

## Code Map

| File                                  | Role                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------- |
| `apps/api/src/sandbox/config.ts`      | Validates the environment and provider file                             |
| `apps/api/src/sandbox/member-auth.ts` | Sign-in, enrollment, sessions, fresh authorization, registration checks |
| `apps/api/src/auth/oidc.ts`           | Provider discovery, authorization URL, code exchange, ID token checks   |
| `apps/api/src/sandbox/app.ts`         | NestJS routes and member-scoped reads                                   |
| `apps/api/src/sandbox/product.ts`     | Wallets, funding, reviews, payments and recovery                        |
| `apps/api/src/sandbox/events.ts`      | Optional signed payment events                                          |
| `apps/api/src/sandbox/main.ts`        | HTTPS listener on loopback and the `sandbox.html` interface             |

The sandbox entry creates no preview service and grants no staff authority.

## Tests

`tests/integration/sandbox-bff.test.ts` runs the real NestJS routes, SDK and PostgreSQL against `tests/fixtures/oidc-upstream.ts`, which signs synthetic ID tokens and rejects unexpected requests. It covers enrollment loss and restart recovery, lost codes, same subject at two issuers, nonce rejection, provider cancellation, workspace mismatch, cookie flags, CSRF and origin checks, refresh, sign-out, replay, encrypted records and size limits. Run it with `npm run test:db`. It does not contact Auth0, Cognito or XKOVA.

To run only the shared callback cases:

```sh
npm run test:db -- tests/integration/sandbox-bff.test.ts -t 'shared callback|requests genuine fresh authorization|never exchanges fresh authority'
```

`tests/e2e/member-interface.spec.ts` replaces API responses to test the interface only. Live checks are [optional](optional-live-testing.md).
