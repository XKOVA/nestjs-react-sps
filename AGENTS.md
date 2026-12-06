# SPS Starter Contributor Guide

This guide is for coding agents and human contributors. The starter is an independently installable Apache-2.0 NestJS + React/Vite example. It serves a **synthetic preview** (`npm start`) and an explicitly configured **experimental sandbox member wallet/payment interface** (`npm run start:sandbox`). Read the [README](README.md), [architecture](docs/architecture.md) and [SDK usage](docs/sdk-usage.md) before editing.

## Commands

Use Node 26.14.0 and npm 11.21.3 from this folder.

| Command                                               | Purpose                                                                                     |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `npm ci --ignore-scripts`                             | Install locked public dependencies                                                          |
| `npm run preview`                                     | Generate local TLS, build and serve the synthetic preview at https://localhost:3443         |
| `npm run dev`                                         | Watch API/UI builds; refresh the browser manually                                           |
| `npm run build` then `npm run start:sandbox`          | Run the sandbox member BFF; see [sandbox setup](docs/live-integration.md)                   |
| `npm run check`                                       | Build, test type-check, formatting, source/bundle hygiene, Markdown links, license metadata |
| `npm test`                                            | Deterministic domain, signed OIDC-double and HTTP tests                                     |
| `npm run test:db`                                     | Real PostgreSQL tests in a uniquely named temporary Docker container                        |
| `npx playwright install chromium`, `npm run test:e2e` | Headless Chromium HTTPS journeys and axe checks; build first                                |
| `npm run test:standalone`                             | Copied-folder install, check, build and test                                                |
| `npm run db:migrate` / `npm run db:cleanup`           | Apply migrations / remove expired records for `DATABASE_URL`                                |
| `npm run format`                                      | Format code and docs                                                                        |

Browser tests use `E2E_PORT` (default 3443) and `E2E_TOUR_PORT` (default `E2E_PORT + 100`). Both must be free; tests never stop or reuse a running server.

## File Map

- `packages/contracts/src/index.ts`: shared runtime schemas for the browser/BFF boundary.
- `apps/api/src/app.ts`, `apps/api/src/preview/`: synthetic preview composition; no upstream calls.
- `apps/api/src/sandbox/`: sandbox entry. `config.ts` validates server configuration, `member-auth.ts` handles OIDC login, enrollment, sessions and fresh actions, `product.ts` handles wallets, funding, reviews and payments, `events.ts` handles optional signed webhooks, `readiness.ts` projects per-chain wallet readiness.
- `apps/api/src/persistence/`: encrypted PostgreSQL stores for SDK records.
- `apps/web/src/`: React UI and schema-validating same-origin client. `sandbox.html`, `src/sandbox-main.tsx`, `src/app/SandboxApp.tsx` and `SandboxProduct.tsx` are the sandbox interface.
- `migrations/`, `tests/`, `scripts/`: versioned schema, tests and local tools.
- `docs/providers/`: Auth0, Amazon Cognito and other OIDC provider setup. Keep callback paths and checks in these guides identical to the code.

## Invariants

- This app is an XKOVA API customer. Use only published `@xkova/sdk` and `@xkova/browser` exports and the [public docs](https://docs.xkova.com/llms.txt). Never invent SDK methods, headers or private endpoints.
- No local signing. Wallet signing happens on the XKOVA-hosted signing page; the BFF never holds or exports member keys.
- Credentials stay server-side: API keys, provider secrets, proofs and session material never reach the browser. `VITE_*` values must not contain secrets. The browser receives safe projections and an opaque HttpOnly cookie.
- Derive member authority from the verified server session and exact issuer/subject binding. Never trust a browser-selected account-holder ID or link identities by email.
- Never auto-retry a mutation. Persist operation identity and reuse its idempotency key for an explicit recovery; reconcile unknown outcomes before creating new work.
- Check a single-chain action on that chain's readiness entry, not the aggregate wallet status. Report `wallet_monitoring_not_ready` (503 with Retry-After) without retrying.
- Represent amounts as decimal strings and integer base units using catalog precision.
- Show confirmation only from authoritative state. A redirect, signing URL or acknowledgment is not authorization or settlement.
- Verify webhook signatures over raw bytes, persist before acknowledging, deduplicate event IDs and treat payloads as hints.
- Preview stays visibly synthetic and refuses live configuration. Sandbox startup fails closed; no fixture fallback for failed live calls.
- The API origin defaults to `https://sandbox-api.xkova.com`. Another installation requires explicit `XKOVA_ALLOWED_API_ORIGINS`; see [configuration](docs/configuration.md).

## Style and Tests

Use strict TypeScript, runtime validation at external boundaries and JSDoc on exported functions, classes and store contracts. Use Title Case for application-owned headings and buttons. See the [experience guide](docs/experience.md) for UI, notification and tour conventions. Add meaningful tests with each behavior change; ordinary tests must run without accounts or credentials. Do not commit `.env` files, TLS keys, auth state or recordings. See [testing](docs/testing.md) and [CONTRIBUTING](CONTRIBUTING.md).
