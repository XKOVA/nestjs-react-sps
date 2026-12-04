# XKOVA member wallet and SPS starter

A standalone NestJS API and React/Vite application for learning the member-wallet and direct-payment journey. Includes strict TypeScript, shared runtime schemas, JSDoc and credential-free tests.

**Status: runnable synthetic preview plus an experimental sandbox wallet/payment interface.** The explicit sandbox entry uses genuine hosted Auth0/Cognito login, published external enrollment and confidential member sessions. It composes canonical provisioning, eligible assets, member-owned funding, durable exact reviews, fresh OIDC authorization, controlled signing handoff and authoritative activity/recovery. Verify wallet admission, provider assurance, signatures and settlement in your own sandbox; no production payment compatibility is advertised. See [compatibility](docs/compatibility.md).

## Tested versions

Server SDK `@xkova/sdk@0.1.0-alpha.19` and browser companion `@xkova/browser@0.1.0-alpha.18` (exact pins), Node 22.23.4, npm 10.9.9 and PostgreSQL 17.11. Full component versions and capability scope are in [compatibility](docs/compatibility.md).

## Run the preview

Prerequisites: Node **22.23.4**, npm **10.9.9**, OpenSSL with `-addext` support. Docker is needed only for database tests. No external accounts or keys are needed.

```sh
npm ci --ignore-scripts
npm run preview
```

Open [https://localhost:3443](https://localhost:3443). The generated certificate is self-signed; accept its localhost browser warning or use your own trusted localhost certificate as described in [configuration](docs/configuration.md). No system trust store is changed. Port 3443 must be free.

Choose **Explore as Alice**, add test funds, open **Send**, review a payment to Bob and **Simulate Authorization**. Use **Continue as Bob** or **Switch Demo Role** to inspect incoming activity. Open **Try Other Outcomes** for review/blocked/failed/unknown scenarios.

All balances, addresses, fees, actors, authorization and settlement are synthetic. Preview state lives in memory and resets on restart. It cannot contact upstream services. It refuses inherited provider/XKOVA configuration; use a clean shell without exported live credentials. No `.env` file is automatically loaded.

**Start Guided Tour** spotlights each task, then returns control to you before an action; it continues through the saved outcome and role handoffs. You can pause, resume or end it. The guided walkthrough explains the next role and action, validates amount precision, and distinguishes pending, unresolved and confirmed outcomes. **Switch Demo Role** preserves saved records; advanced roles/scenarios and technical IDs are available on demand. Actions and outcomes show viewport toasts; errors offer modal details without requiring a scroll to the top. See the [interactive walkthrough and UI maintenance guide](docs/experience.md).

## Commands

| Command                           | Purpose                                                           |
| --------------------------------- | ----------------------------------------------------------------- |
| `npm run dev`                     | Watch API/UI builds; refresh browser manually                     |
| `npm run start:sandbox`           | Start the explicitly configured sandbox member BFF after build    |
| `npm run build`                   | Build contracts, NestJS and React/Vite                            |
| `npm run check`                   | Build, test type-check, formatting, source/bundle and link checks |
| `npm test`                        | Domain, signed OIDC doubles and HTTP integration tests            |
| `npm run test:db`                 | Real isolated PostgreSQL tests; Docker required                   |
| `npx playwright install chromium` | Install bundled test browser                                      |
| `npm run test:e2e`                | HTTPS journeys, keyboard/narrow layout and axe                    |
| `npm run test:standalone`         | Independent copied-folder install/check/build/test                |
| `npm run test:live`               | Optional live coverage status; exit 2, no release gate            |
| `npm run format`                  | Format code/docs                                                  |
| `npm run sbom`                    | Generate ignored CycloneDX dependency inventory                   |

Build before browser tests. Browser tests also own a fresh tour server on `E2E_TOUR_PORT` (default `E2E_PORT + 100`); both ports must be free. If the preview is already running, use `E2E_PORT=4443 npm run test:e2e` for a separate test server; occupied ports are never stopped or reused. Public CI requires no credentials. [Testing](docs/testing.md) describes each test layer.

## Code and setup

The browser calls same-origin `/api` routes and receives safe projections plus an opaque Secure/HttpOnly cookie. Preview selects synthetic identities. The separate `npm run start:sandbox` composition uses the published member-BFF helper and encrypted PostgreSQL stores. Its interface supports sign-in, own profile/wallet reads, policies/verification, canonical provisioning, certified sandbox asset selection, capped funding, exact payment review and recovery, fresh provider authorization, controlled wallet-signing handoff, paginated incoming/outgoing activity, session rotation and exact logout. Follow [sandbox setup](docs/live-integration.md); the financial journey remains separate.

- [Architecture and code paths](docs/architecture.md)
- [Configuration and secret classification](docs/configuration.md)
- [XKOVA Console setup](docs/setup-xkova-console.md) and [sandbox member setup](docs/live-integration.md)
- [Auth0 Free recipe](docs/providers/auth0.md) and [Cognito recipe](docs/providers/cognito.md)
- [Troubleshooting](docs/troubleshooting.md) and [testing](docs/testing.md)
- [Contributing](CONTRIBUTING.md), [agent guide](AGENTS.md), [security](SECURITY.md)
- [SDK usage](docs/sdk-usage.md), [compatibility](docs/compatibility.md), [changelog](CHANGELOG.md)

Generated local API schema: [https://localhost:3443/api/openapi.json](https://localhost:3443/api/openapi.json). `/health/live` and `/health/ready` identify preview and ephemeral persistence.

Customize schemas in `packages/contracts`, fixture behavior in `apps/api/src/preview`, and UI in `apps/web/src`. Production is rejected; preview is for loopback development only. Keep preview/live authority separate.

License: [Apache-2.0](LICENSE), matching the license text distributed with `@xkova/sdk@0.1.0-alpha.19` and `@xkova/browser@0.1.0-alpha.18`. [Dependency attribution](NOTICE.md). Maintainer: XKOVA Developer Experience.

Feedback uses exact-pinned Sonner: routine navigation/refresh stays quiet, meaningful requests and outcomes have compact viewport notices, and errors offer dismissible safe details. See [UI maintenance](docs/experience.md#notifications-and-information-dialogs).

See [SDK Usage](docs/sdk-usage.md) for the current SDK boundaries and reviewed integration paths.
