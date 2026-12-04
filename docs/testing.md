# Testing

All public tests run without provider or Console accounts. Unit and API tests use synthetic data and controlled stand-ins for outside services. Database tests use real PostgreSQL 17 in a Docker container the test runner owns. Browser tests use bundled headless Chromium on a local HTTPS origin. Tests against real Auth0, Cognito and XKOVA are optional; see [optional live testing](optional-live-testing.md).

## Contents

- [Test Commands](#test-commands)
- [What the Tests Do Not Cover](#what-the-tests-do-not-cover)
- [Running Tests Safely](#running-tests-safely)
- [Browser Test Areas](#browser-test-areas)
- [Sandbox Server Tests](#sandbox-server-tests)
- [Screenshots](#screenshots)

## Test Commands

| Command                   | What it checks                                                                                                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check`           | Source and test types, production build, formatting, secret and bundle boundary scan, Markdown links, license metadata                                                                      |
| `npm test`                | Amounts, review ownership and expiry, retry identity, state mapping, configuration isolation, encryption, signed OIDC test double, cookies, CSRF and Origin                                 |
| `npm run test:db`         | Schema and migrations, encrypted reads after restart, cross-instance locks, rollback and expiry, SDK callback recovery, refresh and sign-out races, event deduplication and worker recovery |
| `npm run test:e2e`        | Preview funding and payment, Bob's incoming activity, sign-out, blocked outcome, keyboard use, narrow layout, axe and no outside browser requests                                           |
| `npm run test:standalone` | Installs, builds, checks and tests a copy of this folder with public dependencies only                                                                                                      |
| `npm run test:live`       | Prints that no live driver runs and exits 2, so it never reports a pass                                                                                                                     |

`npm audit`, the license check and the SBOM also run in CI.

## What the Tests Do Not Cover

The tests run the published SDK, the real NestJS routes and real PostgreSQL against stand-ins, not the hosted providers or XKOVA. Simulated authorization in the preview is not a real sign-in. None of these tests shows provider compatibility, physical device signing or settlement.

## Running Tests Safely

Build first. `npm run test:db` starts and stops only its own uniquely named container. It never attaches to another database. Docker and access to the public image are required; if either is missing, the tests did not run.

Playwright uses port 3443 by default. While the preview is running, use `E2E_PORT=4443 npm run test:e2e`. The tests fail if a port is in use and never stop the server on it. Assertions wait on state with a time limit and failed tests are not retried. A failed run may leave synthetic page context in the ignored `test-results` folder. Keep live-run files outside this repository.

Public CI runs only checks that need no secrets, with minimal permissions and pinned Actions. It has no live job and makes no scheduled service calls. Never run fork code with credentials, for example through `pull_request_target`.

## Browser Test Areas

- `tests/e2e/experience.spec.ts`: guided walkthrough, inline validation, role changes, dialog focus and failure feedback.
- `tests/e2e/feedback.spec.ts`: errors stay visible after scrolling, safe details dialogs, Escape and focus, dismissal, single-attempt failures and mobile errors above modal backdrops. A controlled browser clock sets notification timing. Injected responses are failures, never fake successes.
- `tests/e2e/presentation.spec.ts`: contrast, hover and pressed states, focus outlines, reduced motion and narrow dialogs.
- `tests/e2e/tour.spec.ts`: the guided tour runs on its own fresh server on `E2E_TOUR_PORT` (default `E2E_PORT + 100`). It covers the full journey with real TourKit controls, opt-in start, keyboard, mobile and reduced motion, missing targets and no actions from tour buttons.
- `tests/e2e/member-interface.spec.ts` and `tests/e2e/member-product.spec.ts`: the sandbox interface with replaced API responses. They cover provider choice, reads, mobile details, refresh, sign-out, saved reviews after a reload, no replacement of unknown work, fee digest submission, receipts and disabled controls for unresolved work. They make no real sign-in or SDK call.

## Sandbox Server Tests

`tests/integration/sandbox-bff.test.ts` runs the real NestJS server, SDK and PostgreSQL. It covers immutable reviews, refusal of changed input, fees, foreign ownership and CSRF, recovery after a lost response and a restart with the same payment and key, fresh signed OIDC for the same subject, saved-proof signing recovery and funding recovery. Webhook tests cover signed raw events, encrypted deduplication, API reads that ignore misleading payload status and events set aside after five failures.

The recovery cases also show that sign-out, cleanup and a new sign-in do not release unresolved payment or funding work, and that another subject or provider cannot read it. A known payment can be reconciled, freshly authorized and cancelled by the same identity without reusing old proofs or sessions.

## Screenshots

Main browser journeys save named synthetic screenshots in `test-results/.../steps/` and attach them to the Playwright results: welcome, review, outcome, receipt and sign-out. The folder is ignored and replaced on the next run. Keep screenshots you want outside this repository. Provider sign-in pages, tokens, credentials, cookies and real signing screens never belong in public files. Mask and store live-run screenshots privately.
