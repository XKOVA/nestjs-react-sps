# Compatibility

Starter version: 0.1.0-preview.1

## Contents

- [Versions](#versions)
- [Public Contract](#public-contract)
- [Tested Capabilities](#tested-capabilities)
- [SDK Features Used](#sdk-features-used)

## Versions

| Component             | Version                                                                 |
| --------------------- | ----------------------------------------------------------------------- |
| Node / npm            | 26.14.0 / 11.21.3                                                       |
| TypeScript            | 5.9.3, strict                                                           |
| NestJS / Swagger      | 12.6.3 / 12.1.3                                                         |
| React / React DOM     | 19.3.1                                                                  |
| Vite / React plugin   | 8.4.1 / 6.3.1                                                           |
| XKOVA server SDK      | `@xkova/sdk` 0.1.0-alpha.23, public npm, Apache-2.0, server only        |
| XKOVA browser SDK     | `@xkova/browser` 0.1.0-alpha.18, used for `createMemberActionReference` |
| openid-client         | 6.9.1                                                                   |
| Zod / pg              | 4.6.7 / 8.23.1                                                          |
| Vitest                | 5.1.2                                                                   |
| Playwright / Chromium | 1.65.2 / 159.0.8154.6, bundled headless                                 |
| axe Playwright        | 4.14.1                                                                  |
| PostgreSQL            | 17.11, image pinned by digest in Compose and the test runner            |
| Platforms             | macOS arm64 locally; Linux in CI                                        |

TypeScript stays on 5.9.3 because [NestJS Swagger 12.1.3](https://github.com/nestjs/swagger/blob/12.1.3/package.json) declares a TypeScript peer range of `^5.5.0 || ^6.0.0`.

## Public Contract

The server uses the published `@xkova/sdk` member and webhook helpers: authorization transactions, saved-proof verification, `enrollExternalMember` through the `ensureMemberEnrollment` hook, encrypted session stores, cookie and CSRF helpers and raw-body webhook verification. Member authentication applications are set up with the public tenant APIs (`configureOidcApplication` and origin and redirect registration). The browser uses `@xkova/browser` only for `createMemberActionReference`. Payment signing uses the documented HTTP 303 redirect to the hosted signing page; the server SDK has no helper for it. See [SDK usage](sdk-usage.md).

## Tested Capabilities

"Sandbox" below means an XKOVA sandbox environment on Avalanche Fuji. Base and Base Sepolia were not tested.

| Capability                                                            | Automated tests (no accounts)   | Auth0                     | Amazon Cognito     |
| --------------------------------------------------------------------- | ------------------------------- | ------------------------- | ------------------ |
| Hosted sign-in, enrollment, session and sign-out                      | Signed test doubles, PostgreSQL | Tested in sandbox         | Tested in sandbox  |
| Session end at ID token expiry                                        | Unit and PostgreSQL tests       | Not run (60 minute token) | Tested in sandbox  |
| Per-chain wallet readiness                                            | Unit and PostgreSQL tests       | Tested in sandbox         | Tested in sandbox  |
| Payment with fresh authorization and hosted signing, settled on chain | Test doubles                    | Tested in sandbox         | Tested in sandbox  |
| Recipient isolation and sign-out replay refusal                       | HTTP and PostgreSQL tests       | Tested in sandbox         | Tested in sandbox  |
| Sandbox funding                                                       | Test doubles                    | Needs verification        | Needs verification |
| Optional signed payment events                                        | PostgreSQL tests                | Not tested                | Not tested         |
| Physical passkeys and device sync                                     | None                            | Not tested                | Not tested         |
| Production                                                            | Rejected by the code            | Not supported             | Not supported      |

Other OIDC providers are not tested; see [other OIDC providers](providers/oidc.md). `DEMO_USDC` and `Preview network` in the preview are synthetic. Live checks are optional; see [optional live testing](optional-live-testing.md).

## SDK Features Used

Used: per-chain wallet readiness for the payment review, the `wallet_monitoring_not_ready` refusal (503 with Retry-After, never retried), the SDK terminal-session check, the stored refresh ceiling, optional `gross_amount` typing (still sent) and display of `failure_reason_detail`.

Not used: embedded and in-page presentations, step plans, `net_amount` and recipient payment notices.
