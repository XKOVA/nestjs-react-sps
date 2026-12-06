# XKOVA Member Wallet and SPS Starter

A NestJS API and React app that shows how members sign in with your own identity provider, get an XKOVA wallet, add sandbox funds and send a direct payment. It uses the public XKOVA server SDK, strict TypeScript and tests that run without any accounts.

Status: Sandbox only. Member sign-in and the full payment journey are tested with Auth0 and Amazon Cognito in an XKOVA sandbox environment on Avalanche Fuji. Production use is not supported.

## Contents

- [Bring Your Own Sign-On](#bring-your-own-sign-on)
- [Explore Without an Account](#explore-without-an-account)
- [Run With Your Own Accounts](#run-with-your-own-accounts)
- [Tested Versions](#tested-versions)
- [Commands](#commands)
- [Documentation](#documentation)
- [Customize the Starter](#customize-the-starter)
- [License and Support](#license-and-support)

## Bring Your Own Sign-On

This starter is an XKOVA integration behind your own identity provider: Auth0, Amazon Cognito or another OIDC provider. The app signs in members only; it has no staff or Console sign-in.

How it works:

1. Your provider signs the member in on its own hosted page.
2. The starter's server exchanges the authorization code for a signed ID token, checks it, and exchanges it for an XKOVA member session. The browser receives only an HttpOnly cookie.
3. The server asks XKOVA to create the member's wallet. XKOVA holds the keys.
4. Before a payment, the member signs in again at the provider. Signing then happens on an XKOVA-hosted page.
5. The server reads wallets, balances, payments and activity through the XKOVA API and shows only verified results.

```mermaid
flowchart LR
  Browser[Member browser] -->|Sign in| IdP[Your identity provider]
  IdP -->|Authorization code| Server[Starter server]
  Server -->|ID token, wallet and payment requests| API[XKOVA API]
  API -->|Verified results| Server
  Browser -->|Payment signing| Hosted[XKOVA-hosted signing page]
```

### What You Configure in Your Provider

| Setting          | Value                                                                 |
| ---------------- | --------------------------------------------------------------------- |
| Application type | Confidential web application with a client secret                     |
| Grant and PKCE   | Authorization code with S256 PKCE                                     |
| Token endpoint   | Client secret sent in the request body (`client_secret_post`)         |
| Scopes           | `openid email profile`                                                |
| ID token         | RS256, with `auth_time`                                               |
| Sign-in callback | `https://localhost:5443/api/auth/PROVIDER/callback`                   |
| Action callback  | `https://localhost:5443/api/actions/PROVIDER/callback`, unless shared |

`PROVIDER` is `auth0`, `cognito` or `oidc`. Use `oidc` for any other OIDC provider; it is tested only with a simulated provider. With `"actionCallbackMode": "shared-login"`, fresh authorization reuses the sign-in callback and you register only that one.

### What You Configure in XKOVA

In the XKOVA Console, in a sandbox workspace you own:

- A member authentication (OIDC) application with the same issuer, client ID as audience, JWKS URI, RS256 and `authorization_nonce` proof binding.
- The browser origin and each callback, registered with purpose `authorization_result`.
- A sandbox API key (`xkv_test_...`) for that application, kept on the server.

The server reads these settings back at startup and refuses to start if any differ.

### Provider Guides

- [Auth0](docs/providers/auth0.md)
- [Amazon Cognito](docs/providers/cognito.md)
- [Other OIDC providers](docs/providers/oidc.md)

## Explore Without an Account

The preview shows the same journey with synthetic data. It needs no accounts or keys and makes no outside calls.

Prerequisites: Node 26.14.0, npm 11.21.3 and OpenSSL with `-addext` support. Port 3443 must be free.

```sh
npm ci --ignore-scripts
npm run preview
```

Open [https://localhost:3443](https://localhost:3443). The certificate is self-signed for localhost; accept the browser warning or use your own certificate as described in [configuration](docs/configuration.md). Nothing is added to the system trust store.

Choose **Explore as Alice**, add test funds, open **Send**, review a payment to Bob and choose **Simulate Authorization**. Use **Continue as Bob** or **Switch Demo Role** to see the incoming payment. **Try Other Outcomes** shows review, blocked, failed and unknown results. **Start Guided Tour** walks through each step and hands control back before every action.

All balances, addresses, fees, users, authorization and settlement in the preview are synthetic. State is held in memory and resets on restart. The preview refuses to start if provider or XKOVA variables are set, so run it from a clean shell. No `.env` file is loaded. See the [walkthrough guide](docs/experience.md).

## Run With Your Own Accounts

`npm run start:sandbox` starts the real member server and its own interface. It needs a PostgreSQL database, local TLS files, your provider application and your XKOVA sandbox application. Follow these in order:

1. [XKOVA Console setup](docs/setup-xkova-console.md)
2. A provider guide from the list above
3. [Configuration](docs/configuration.md)
4. [Sandbox setup](docs/live-integration.md)

## Tested Versions

| Component         | Version                                     |
| ----------------- | ------------------------------------------- |
| XKOVA server SDK  | `@xkova/sdk` 0.1.0-alpha.19 (exact pin)     |
| XKOVA browser SDK | `@xkova/browser` 0.1.0-alpha.18 (exact pin) |
| Node / npm        | 26.14.0 / 11.21.3                           |
| PostgreSQL        | 17.11                                       |

Full versions and what each capability was tested against are in [compatibility](docs/compatibility.md).

## Commands

| Command                           | Purpose                                                     |
| --------------------------------- | ----------------------------------------------------------- |
| `npm run preview`                 | Create local TLS files, build and serve the preview         |
| `npm run dev`                     | Rebuild API and UI on change; refresh the browser manually  |
| `npm run build`                   | Build contracts, API and UI                                 |
| `npm run start:sandbox`           | Start the sandbox member server after a build               |
| `npm run check`                   | Build, type-check tests, formatting, source and link checks |
| `npm test`                        | Unit, signed OIDC test double and HTTP tests                |
| `npm run test:db`                 | PostgreSQL tests in a temporary Docker container            |
| `npx playwright install chromium` | Install the test browser                                    |
| `npm run test:e2e`                | Browser journeys, keyboard, narrow layout and accessibility |
| `npm run test:standalone`         | Install, check, build and test a copy of this folder        |
| `npm run test:live`               | Print the optional live testing note; exits 2               |
| `npm run format`                  | Format code and docs                                        |
| `npm run sbom`                    | Write a CycloneDX dependency inventory (not committed)      |

Build before browser tests. They start their own servers on `E2E_PORT` (default 3443) and `E2E_TOUR_PORT` (default `E2E_PORT + 100`), and fail if either port is in use. If the preview is running, use `E2E_PORT=4443 npm run test:e2e`. CI needs no credentials. See [testing](docs/testing.md).

## Documentation

- [Architecture and code paths](docs/architecture.md)
- [Configuration](docs/configuration.md)
- [XKOVA Console setup](docs/setup-xkova-console.md)
- [Sandbox setup](docs/live-integration.md)
- [SDK usage](docs/sdk-usage.md)
- [Compatibility](docs/compatibility.md)
- [Testing](docs/testing.md) and [optional live testing](docs/optional-live-testing.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Walkthrough and UI guide](docs/experience.md)
- [Contributing](CONTRIBUTING.md), [contributor guide for agents](AGENTS.md) and [security](SECURITY.md)
- [Changelog](CHANGELOG.md)

With the preview running, the API schema is at [https://localhost:3443/api/openapi.json](https://localhost:3443/api/openapi.json). `/health/live` and `/health/ready` report preview mode and in-memory storage.

## Customize the Starter

- Shared browser and server schemas: `packages/contracts`
- Preview data and behavior: `apps/api/src/preview`
- Sandbox server: `apps/api/src/sandbox`
- UI: `apps/web/src`

Keep preview and sandbox code separate. The preview runs on loopback only and refuses production settings.

## License and Support

License: [Apache-2.0](LICENSE), the same license text shipped with `@xkova/sdk` 0.1.0-alpha.19 and `@xkova/browser` 0.1.0-alpha.18. See [dependency attribution](NOTICE.md).

Maintainer: XKOVA Developer Experience. Report security issues as described in [SECURITY](SECURITY.md).
