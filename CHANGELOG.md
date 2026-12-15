# Changelog

## 0.1.0-preview.2 (December 13, 2026)

### Release Highlights

- Pin the server SDK to `0.1.0-alpha.24` and retain `@xkova/browser@0.1.0-alpha.18`. Alpha.24 adds an optional verified sign-in email to member enrollment. The starter does not send it, so enrollment is unchanged.

## 0.1.0-preview.1 (December 6, 2026)

### Release Highlights

- Pin the server SDK to `0.1.0-alpha.23` and retain `@xkova/browser@0.1.0-alpha.18`.
- Show token standard and token ID in member balances. Check the selected chain’s wallet readiness before funding or paying.
- Show a clear HTTP 409 when sandbox payment pricing needs a committed fee schedule.
- Verify Auth0 sign-in, hosted signing and confirmed settlement in the public sandbox.

### Earlier Preview Changes

### Sign-On and Documentation

- Add a Bring Your Own Sign-On overview to the README and a guide for other OIDC providers.
- Add an `oidc` provider ID for any other OpenID Connect provider, alongside `auth0` and `cognito`. The provider file now holds one to three records. The `oidc` ID is tested only with a simulated provider.
- Remove the unused provider sign-out return URL from the Auth0 and Cognito guides; the starter does not call the provider's sign-out endpoint.
- Rewrite the public docs in plain language and add contents lists.

### Configuration and Dependencies

- Use Node.js 26.14.0 with its bundled npm 11.21.3 and Node.js 26 type definitions.
- Add `XKOVA_ALLOWED_API_ORIGINS` for other XKOVA installations. The built-in allowlist contains only `https://sandbox-api.xkova.com`.
- Pin server SDK alpha.19 and browser SDK alpha.18. Earlier pins were server alpha.7 and alpha.8.
- Override `ws` to `8.23.0` (GHSA-37g9-w4hg-h9qr, used through `viem`); `npm audit` reports 0 vulnerabilities.
- Update dependencies to the latest release in their current major version, including NestJS 12.6.3, Vite 8.4.1, Playwright 1.65.2, openid-client 6.9.1 and jose 6.2.19. TypeScript stays on 5.9.3.
- Update the CI actions to `actions/checkout` 7.0.1 and `actions/setup-node` 7.1.0, pinned by commit.
- Remove license records for packages that are no longer installed.

### Sandbox Member Interface

- Check the payment review against the selected chain's wallet readiness, report `wallet_monitoring_not_ready` without retrying, use the SDK session-end check, store the SDK refresh ceiling and show payment failure detail.
- Add wallet setup, eligible sandbox assets, limited funding with recovery, immutable reviews, exact amounts, fee confirmation, idempotent payment creation, fresh provider authorization for the same subject and the hosted signing redirect.
- Add receipts, activity, recovery, read-only status polling, optional signed payment events with API reconciliation and failed-event set-aside.
- Add the sandbox interface, tour chapters, notifications and receipt dialogs. The browser SDK supplies only the review reference helper.

### Preview

- Add a NestJS and React synthetic wallet, funding, immutable review, simulated authorization, activity and sign-out.
- Add strict schemas, integer amounts, idempotency, cookie, CSRF and Origin protection and local HTTPS.
- Add encrypted PostgreSQL SDK stores and a durable verified event inbox, with concurrency and recovery tests.
- Add a guided preview, role cards and role switching, amount feedback, status explanations and keyboard-friendly dialogs.
- Add a TourKit React 0.2.0 guided tour with pause, resume and end, and full guided browser journeys.
- Add viewport notifications, including inside dialogs, and safe detail dialogs.
- Place the continuation card after the workspace, keep progress above it and add a sidebar guide that collapses on phones.
- Use Title Case for headings and actions, complete button palettes, clearer field borders and status colors, with contrast tests.
- Add signed OIDC test doubles, HTTP and Chromium/axe journeys, public CI and copied-folder checks.
- Production is not supported.
