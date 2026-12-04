# Compatibility: 0.1.0-preview.1

| Component                | Selected / tested version                                                      |
| ------------------------ | ------------------------------------------------------------------------------ |
| Node / npm               | 22.23.4 / 10.9.9                                                               |
| TypeScript               | 5.9.3, strict                                                                  |
| NestJS / Swagger         | 12.3.3 / 12.1.0                                                                |
| React / React DOM        | 19.3.1                                                                         |
| Vite / React plugin      | 8.3.5 / 6.2.1                                                                  |
| XKOVA SDK                | 0.1.0-alpha.19, public npm, Apache-2.0, server-side only                       |
| Browser reference helper | `@xkova/browser` 0.1.0-alpha.18 for `createMemberActionReference`              |
| openid-client            | 6.8.9                                                                          |
| Zod / pg                 | 4.6.7 / 8.23.1                                                                 |
| Vitest                   | 5.1.0                                                                          |
| Playwright / Chromium    | 1.64.1 / 156.0.8078.4, bundled headless                                        |
| axe Playwright           | 4.14.0                                                                         |
| PostgreSQL               | 17.11, public multi-architecture image pinned by digest in Compose/test runner |
| Local platform           | macOS arm64; Linux CI configured                                               |

## Public Contract

The API uses the published `@xkova/sdk` member-BFF and webhook helpers: authorization transactions, staged-proof verification, `enrollExternalMember` through the `ensureMemberEnrollment` hook, encrypted session stores, cookie/CSRF helpers and raw-body webhook verification. The browser uses `@xkova/browser` only for `createMemberActionReference`. Member payment signing uses the documented controlled HTTP 303 exchange on the hosted signing page; the server SDK exports no helper for it. See [SDK usage](sdk-usage.md).

Member trust registration uses the public tenant APIs (`configureOidcApplication`, origin and redirect registration). Never use undocumented JIT enrollment, create an unbound substitute or link providers by email.

## Capability Claims

| Capability                                 | Preview / deterministic foundations    | Auth0 live application       | Cognito live application     |
| ------------------------------------------ | -------------------------------------- | ---------------------------- | ---------------------------- |
| UI wallet/fund/send/receive/activity       | Real sandbox source + synthetic checks | Unverified live integration  | Unverified live integration  |
| Provider settings and provider-only login  | Signed doubles test our adapter        | Provider login verified      | Provider login verified      |
| XKOVA external enrollment/proof exchange   | SDK/store recovery double              | Earlier SDK release verified | Earlier SDK release verified |
| Exact application refresh/logout           | Real SDK/store tests with doubles      | Earlier SDK release verified | Earlier SDK release verified |
| Canonical wallet/provisioning/catalog      | Real source + SDK/double tests         | Pending                      | Pending                      |
| Funding / fresh action / signing / payment | Real source + SDK/double tests         | Pending separate gates       | Pending separate gates       |
| Physical passkeys / device sync            | No claim                               | Not run                      | Not run                      |
| Production                                 | Rejected                               | Unsupported                  | Unsupported                  |

`DEMO_USDC` and `Preview network` are synthetic. A real eligible network/asset pair, fresh-action assurance policy and human signing must be verified in your own sandbox. No universal OIDC compatibility is claimed. Live provider checks are optional maintenance coverage; see [optional live testing](optional-live-testing.md).

## Current SDK Adoption

Adopted: per-chain wallet readiness for the payment review gate, the `wallet_monitoring_not_ready` refusal (503 with Retry-After, never retried), the SDK terminal-session predicate, persistence of the SDK refresh ceiling, optional `gross_amount` typing (still sent) and display of `failure_reason_detail`. Not adopted: embedded/in-page presentations, step plans, `net_amount` and recipient payment notices.
