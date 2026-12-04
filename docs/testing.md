# Testing

Auth0/Cognito end-to-end runs are optional, change-based checks, not release gates. See [optional live testing](optional-live-testing.md).

Public checks never need provider/Console accounts. Unit/API tests use synthetic data and controlled upstreams. Database tests use actual PostgreSQL 17 in an owned Docker container, including SQL locks/WAL/fsync. Its private 256 MiB tmpfs isolates host disk contention; it is not a database emulator or a host power-loss durability qualification. Browser tests use bundled headless Chromium on one local HTTPS origin. No traces/videos of live authentication are recorded.

| Command                   | Evidence produced                                                                                                                                                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check`           | Source/test types, production frontend build, formatting, basic secret/bundle-boundary and Markdown link scan                                                                                                                     |
| `npm test`                | Exact amounts, immutable review/ownership/expiry, retry identity, state mapping, configuration isolation, authenticated encryption, signed OIDC-double claims/signatures/PKCE, flow cookie, HTTP sessions/CSRF/Origin             |
| `npm run test:db`         | Fresh schema/reapplication, encrypted restart reads, cross-instance locks, rollback/deletion/TTL/rotation, real SDK callback recovery/staged proof/replay checks, refresh/logout races, durable deduplication and worker recovery |
| `npm run test:e2e`        | Alice funding/payment review/simulated confirmation, Bob incoming activity/detail, logout denial, blocked outcome, keyboard activation, narrow layout, axe and no external browser requests                                       |
| `npm run test:standalone` | Temporary independently copied folder installs/builds/checks/tests using only public dependencies                                                                                                                                 |
| `npm run test:live`       | Reports that no live driver runs; returns 2 to prevent false green                                                                                                                                                                |

## Coverage Limits

Deterministic tests exercise the published SDK, real NestJS routes and real PostgreSQL against controlled upstream doubles, not the hosted provider or XKOVA service. Preview simulated authorization is not a fresh human proof. None of these checks establishes provider compatibility, physical device signing or settlement.

## Running safely

Build first. `npm run test:db` owns only its uniquely named temporary test container. It never attaches to another database or stops unrelated applications. Docker and public image access are prerequisites; failure to obtain them is a failure/not-run, never pass. Compose is for explicit local foundation work, not required by preview.

Playwright defaults to port 3443. Use `E2E_PORT=4443 npm run test:e2e` while the preview is running. It fails if the selected port is occupied; do not kill the listener. Tests use bounded state assertions with no rerun-to-green retries. On a failed public test, ignored `test-results` may contain synthetic page context. Keep any live-run artifacts outside this repository.

Public PR CI runs only no-secret lanes, minimal permissions and pinned Actions. Future trusted live automation must run reviewed immutable candidate code with protected credentials; never execute fork code through `pull_request_target`. The current workflow does not include a live job or scheduled service calls.

Before advertising a capability, rerun the relevant checks against the exact commit. `npm audit`, the license check and the SBOM run in CI.

The [experience guide](experience.md) maps the guided walkthrough, inline validation, role handoffs, dialog focus/failure feedback and regression scope. `tests/e2e/experience.spec.ts` adds interaction checks; it does not replace live acceptance evidence. Failure injection only aborts requests or returns an explicit error; it never fabricates a successful upstream action.

## Screenshot checkpoints

Main browser journeys save named synthetic checkpoints under each test’s `test-results/.../steps/` and attach the PNGs to Playwright results: welcome/workspace, exact review, independent approvals where applicable, confirmed outcome/receipt and logout. Existing mobile snapshots remain available. Failure capture is restricted to visibly synthetic loopback pages. Output is ignored and may be replaced by the next run; retain desired evidence outside this public repository. No provider login, token, credential, cookie or real signing image belongs in public artifacts. Live-run screenshots need separate redaction and private storage.

## Notification regressions

`tests/e2e/feedback.spec.ts` covers persistent viewport errors after scrolling, safe support-details dialogs, Escape/focus/dismissal, explicit single-attempt failure behavior and mobile errors above native modal backdrops. Existing experience/product tests also verify input preservation, role handoffs and read-only details. Notification timing uses a controlled browser clock; injected responses are explicit failures, never fabricated successes.

## Guided-tour project

The `guided-tour` project owns a second fresh fixture server, distinct from the existing product regressions. `E2E_TOUR_PORT` defaults to `E2E_PORT + 100` (4543 with the recommended 4443 base). Both ports must be free and distinct; neither server is reused or an operator application stopped. Run the usual build and `E2E_PORT=4443 npm run test:e2e` for both projects. `tests/e2e/tour.spec.ts` covers the complete primary process, role handoffs and authoritative synthetic results while exercising actual TourKit controls. It also checks opt-in/no automatic popup, Back/arrow keys, Escape/focus, mobile/reduced-motion layout, safe target failure and no mutations from explanatory controls. The provider makes no external calls.

## Sandbox Member Interface Checks

`tests/e2e/member-interface.spec.ts` uses explicit frontend projection fixtures to exercise provider selection, safe reads, mobile details/focus, refresh/logout and fail-closed configuration feedback. It performs no real authentication or SDK call. Database tests separately exercise real NestJS/SDK/PostgreSQL composition and reject a session inconsistent with its verified enrollment. Optional real-provider login results do not establish the financial journey.

## Real Sandbox Product Contributor Coverage

`tests/integration/sandbox-bff.test.ts` exercises actual NestJS/SDK/PostgreSQL composition, immutable exact reviews, changed-input/fee/ownership/CSRF denial, post-acceptance response loss and restart reuse of the same payment/key, exact-subject fresh signed OIDC and staged-proof signing handoff recovery, and member-owned funding recovery. Webhook tests cover optional signed raw ingress, encrypted durable deduplication and authoritative reads despite misleading/reordered payload status; exhausted jobs are retained after five failures.

`tests/e2e/member-product.spec.ts` uses explicit frontend projection doubles only: saved review/input after loss/reload, no replacement on unknown state, authoritative fee-digest submission, keyboard receipt/focus, provider navigation, narrow reduced-motion tour and no mutation from explanatory controls. These tests are visibly synthetic and do not prove real wallet/provider/signing/settlement acceptance. Use fresh owned `E2E_PORT`/`E2E_TOUR_PORT`; never reuse a preview.

The financial recovery cases additionally prove that logout, credential/intent expiry cleanup and fresh login do not release ambiguous payment/funding fences. Another subject/provider cannot read them. A known payment can reconcile, request a fresh resource action and cancel under the same exact identity after old SDK intent cleanup, without rebinding old proof/session authority. The explicit frontend fence fixture shows both unavailable creation controls disabled and issues no mutation.
