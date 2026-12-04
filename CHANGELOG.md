# Changelog

## 0.1.0-preview.1: unreleased

- Add `XKOVA_ALLOWED_API_ORIGINS` for explicitly configured XKOVA installations; the built-in allowlist names only `https://sandbox-api.xkova.com`.
- Remove retired license-evidence records for packages no longer installed.
- Override `ws` to `8.23.0` (GHSA-37g9-w4hg-h9qr, reached through `viem`); `npm audit` reports 0 vulnerabilities. `viem` is unchanged.
- Pin server SDK alpha.19 and browser alpha.18. Gate the payment review on the selected chain's wallet readiness entry, report `wallet_monitoring_not_ready` without retrying, use the SDK terminal-session predicate, persist the SDK refresh ceiling and show bounded payment failure detail. Opt-in presentations, step plans, `net_amount` and recipient notices are not adopted.

- Update the exact public server SDK pin/lockfile to alpha.8.

- Add exact-pinned TourKit React 0.2.0 full-process guides with state-aware chapters, explicit action handoffs, pause/resume/end, native-modal focus and complete guided browser journeys.

- Add viewport toasts for requests, errors, refreshes and result changes, including inside modals; add safe detail dialogs and keep input/role scope intact.

- Pin server SDK alpha.7 in the API workspace and lockfile.

- Move continuation after the workspace/review, keep progress above it, and explain the demo/roles/key concepts in a sidebar guide that collapses on phones.

- Use Title Case for headings/actions; fix saved-record and recommended-role hover colors, add pressed/disabled/focus palettes, clearer field borders and semantic confirmation/status colors, with rendered contrast regressions.

- Add a guided preview, explanatory role cards and role switching, exact-amount feedback, status explanations, optional technical/scenario details and keyboard-friendly dialogs; expand browser regressions.

- Standalone NestJS + React/Vite synthetic wallet, funding, immutable review, simulated authorization, activity and exact preview logout.
- Strict schemas, integer amounts, idempotency, cookie/CSRF/Origin protection and local HTTPS.
- Encrypted PostgreSQL SDK stores and durable verified inbox foundations, with real concurrency/recovery tests.
- Signed OIDC doubles, HTTP and Chromium/axe journeys, public CI and copied-folder verification.
- Production unsupported.

## Unreleased Sandbox Product Composition

- Added member-owned wallet onboarding, eligible sandbox assets, capped funding and durable recovery.
- Added immutable SDK reviews, exact integer amounts, authoritative fee acceptance, idempotent payment preparation, fresh exact-subject provider authorization and controlled signing handoff.
- Added authoritative receipt/activity/recovery, bounded read-only polling, signed durable payment hints/current-resource reconciliation and failed-job quarantine.
- Added sandbox product UI and presentation-only TourKit chapters with viewport feedback and native receipt dialogs. Exact public browser alpha.9 supplies only the review-reference helper.
