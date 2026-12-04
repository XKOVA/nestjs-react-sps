# Member wallet and SPS preview walkthrough

This is a credential-free, synthetic learning journey. The guide reads validated server projections; a checked step is preview progress, not proof of real SSO, authorization, owner signing or settlement.

## Follow the guide

1. Choose **Explore as Alice**. Her fixture wallet already has a starting balance; adding test funds is optional.
2. Follow **Review a Payment**. Enter an exact amount, then inspect the recipient, network, amount, fee and total before **Simulate Authorization**.
3. Wait for the saved operation to confirm. The guide distinguishes submission from confirmation and directs unresolved results back to the existing record.
4. Choose **Continue as Bob**, then **View Activity** to inspect the recipient’s incoming payment. The role switch discards Alice’s unsubmitted review.
5. **Receive** offers a copy button with success/failure feedback. The destination is a preview identifier, not an on-chain address.

## Explore deliberately

**Switch Demo Role** changes the server-owned fixture session without restarting or clearing saved records. It is available only in preview; it is not a production role switch or an authentication integration. The current role is disabled in the picker. Escape/Close dismisses the dialog, restores focus and sends no request. A failed change remains visible inside the picker and asks you to refresh the session.

Open **Try Other Outcomes** in the payment form to explore review, blocked, failed and unknown results. Funding is capped at 1,000 DEMO_USDC per request and 10,000 per member per run.

Amounts remain decimal text and are never rounded through floating-point conversion. Inline guidance explains invalid or excessive precision; the backend still validates the amount, authority, balance and policy. Essential review fields stay visible. Opaque IDs and digests are under **Technical Details**.

Pending means saved and awaiting an outcome. Unknown means unresolved, not failed or successful. Refresh the existing operation before repeating a mutation. Failed confirmation dialogs retain their feedback inside the dialog and direct you back to refresh the record. Inputs remain editable. Test state is in memory and resets if the API is restarted.

## Maintain the experience

`apps/web/src/app/App.tsx` derives the guide from the validated wallet, review and operation/activity projections. `features/payments/PaymentForm.tsx` keeps the exact reviewed intent and authorization control separate.

- `apps/web/src/app/demoRoles.ts`: purpose and ordering of fixture role cards; no authority grants.
- `apps/web/src/components/Experience.tsx`: progress strip above the workspace, a single continuation card below the work/review, role picker, amount field, status help, confirmations and support details. Native modal dialogs keep keyboard focus inside; Escape/Back is non-mutating. Next-step links focus the destination and honor reduced-motion preferences.
- `apps/web/src/components/amount.ts`: display and input guidance without precision loss; server rules remain authoritative.
- `apps/web/src/experience.css`: responsive guide/dialog styles and visible focus. This starter owns its components and styles.
- `tests/e2e/experience.spec.ts`: interaction regressions for T20; the existing `preview.spec.ts` keeps the main product and permission journey.

Keep user guidance based on server state. A guide button may focus/prefill a form, explicitly change a preview identity or request a read-only refresh/receipt. It must not silently prepare, approve, sign or submit a financial action. Keep fixture controls out of a future live identity path. Changes to shared-looking local copies must be reviewed and tested in every affected standalone starter.

## Verify without interrupting a preview

```sh
npm run build
E2E_PORT=4443 npm run test:e2e
```

The default browser-test port is 3443; the override uses a separate owned HTTPS server and fresh fixture state. An occupied test port fails; no operator app is stopped or reused. The running preview can stay on 3443. Browser tests use bundled headless Chromium and require no service accounts or keys.

Covered interactions: Decimal validation without rounding; exact review total; role changes clear another member’s review; copy feedback; modal Escape/focus restoration and visible failed-role-change feedback. Existing tests retain confirmation, incoming activity, blocked outcomes, logout and external-request isolation.

Desktop and 390px checks, keyboard interaction and axe supplement visual review. They do not certify every browser, assistive technology, real wallet prompt, physical device or live provider journey. See [testing](testing.md).

## Presentation conventions

Application-owned headings, action labels, dialog titles, disclosure controls, walkthrough steps and browser-tab titles use Title Case. Keep short connecting words such as “a”, “the”, “as”, “of” and “to” lower case inside a title; preserve acronyms such as XKOVA, SPS, TAMS and API. Descriptions stay in sentence case. Preserve user-entered names/descriptions, amounts, addresses and identifiers rather than changing their casing with CSS.

`apps/web/src/style.css` defines complete per-button palettes with `--button-bg`, `--button-hover-bg`, `--button-active-bg`, `--button-color` and `--button-border`. Primary, secondary, quiet, saved-record, activity/navigation, role-card and destructive-confirmation variants retain readable text in every state. `experience.css` owns role-card palettes, status feedback and the focus indicator. Disabled controls use a stable neutral surface and a not-allowed cursor; hover and pressed styles apply only to enabled buttons. Destructive confirmations use red, unresolved/review states use amber, and confirmed states use green alongside text and symbols.

`tests/e2e/presentation.spec.ts` and `support/presentation.ts` measure rendered/composited text contrast (at least 4.5:1), field boundary contrast (3:1), distinct pointer hover/press states, stable disabled styling, visible keyboard outlines (3:1 against their surrounding surface), reduced motion and narrow dialog layout. Existing product tests exercise saved-record/activity rows and destructive confirmations without activating them during style measurements. The checks supplement visual review and axe; they are not a certification of every assistive technology or browser.

## Workspace flow and sidebar

Progress stays above the workspace without an action button. The single **Continue the Demo** card follows the forms, saved records and exact review, before the footer. It derives its next action from the same validated state as before. Role changes focus the new workspace heading so the user can review the new role’s task; they do not leave focus on the old continuation control.

`apps/web/src/components/DemoGuide.tsx` gives the sidebar a teaching purpose: a short outcome, the flow, the current fixture role, who does what and a key concept for this demo. SPS also retains its section navigation. The disclosure opens by default on desktop and collapses at 850px or narrower; **About This Demo** remains keyboard-accessible on phones. Content and styles are owned by this folder. The guide is explanatory and confers no authority.

The presentation regression checks that the continuation follows the visible work, progress contains no button, the selected role is explained, and the mobile guide opens/closes with the keyboard without overflow or axe violations. Named workflow screenshots include the new placement and sidebar; retain them using the existing screenshot procedure.

## Notifications and information dialogs

`apps/web/src/components/Notifications.tsx` adapts exact-pinned **Sonner 2.0.8** to the app’s safe notification API. Routine role changes, refreshes, navigation and record selection stay quiet. Meaningful requests use one keyed progress/outcome notice; progress appears only after 600ms, avoiding flashes for quick requests. Copy feedback and newly observed important outcomes remain visible. Field guidance stays inline; native validation explains the actual highlighted field without changing its value or focus. Valid submission clears that field notice.

Errors remain until dismissed. Completed success/information messages expire after 4.5 seconds of active display, with Sonner handling hover/focus pause, swipe, stacking and exit animation. Up to three notices are visible; repeated keyed errors are deduplicated. Clearing or dismissing a request prevents late responses from restoring its feedback. Identity changes clear the prior scope. No toast retries a mutation or claims settlement from a request acknowledgment.

Toasts use a compact bottom-right viewport stack, clamped on narrow screens. A stable portal container moves into the active native dialog so feedback stays above its backdrop without restarting its lifetime or covering the heading/close control. Errors offer **View Details**, recovery guidance and an optional safe support request ID in a read-only dialog. The stack hides while details are open; Escape/Close restores focus to the original details control. Never pass tokens, cookies, provider proofs, raw responses or stacks to this component.

The browser announces safe validated result transitions, with distinct pending, review, blocked, failed, unknown and synthetic-confirmed wording. Initial history or a newly selected actor establishes a baseline rather than replaying past successes. An accepted request is not settlement. Notifications never retry an action or grant authority; refresh the existing record after an ambiguous response.

Selecting an activity row opens **Operation Detail** in a read-only modal. Copy feedback is also retained beside the receive address; the toast owns its live announcement.

`tests/e2e/feedback.spec.ts` extends T20: an explicit synthetic error stays visible after eleven seconds and scrolling, support details stay in the modal, Escape restores focus, dismissal works, and no mutation is retried. A 390px failure inside the role picker stays above its backdrop and leaves the current role intact. Existing journey tests retain confirmation/permission behavior; axe covers the new modal states. These tests do not establish live provider or real signing compatibility.

## Full-process TourKit guide

Choose **Start Guided Tour** on the welcome page or below the workspace. The opt-in guide uses exact-pinned [TourKit React 0.2.0](https://github.com/yz174/tourkit) with a local card slot and the starter's colors. It starts from the current saved state; it never resets the demo. New reviews take priority over historical success, and active treasury/issuer records must be selected before their next approval is explained. The progress strip still describes the complete journey, while the spotlight counter describes explanatory points within the current task.

**Next** and **Back** explore that task. **Try This Step** closes the overlay and focuses the actual app control or form. The user then performs the action. A changed validated state opens the next chapter, including explicit role handoffs. Pending/unknown chapters remain available through **Resume Guided Tour** while the existing bounded status reads do their work. A failed request leaves the task and values in place with its normal toast. No tour callback signs in, approves, funds, submits, retries or grants permission. **Finish Guided Tour** ends presentation only; it is not a financial result.

**Pause Tour**, Escape and **End Tour** remain available. Resume reopens the current task from its first explanation; reloading ends the in-memory tour without resetting saved demo records. The card traps keyboard focus only while it is open; pausing restores focus or hands it to the real control. Native receipt/activity dialogs keep their tour in the same top layer, and closing a tour returns focus inside that dialog. Other open dialogs suspend unrelated tour highlights. Missing targets abort with an error toast instead of silently skipping a required step. The card fits 390px screens and reduced motion is honored. The local card slot clamps TourKit 0.2.0 placement to the viewport for large or edge-adjacent highlights; keep this browser regression when upgrading. Tours are held in memory, with no analytics, recorder, AI service, localStorage record or external request.

Code map:

- `apps/web/src/app/tour.ts`: app-specific safe state to chapters, copy and stable targets. Keep the complete product flow here, including incomplete/error outcomes.
- `apps/web/src/components/DemoTour.tsx`: TourKit provider, custom card, in-memory lifecycle, launcher, modal container and focus handoff. `useDemoTour` reports presentation data only; it receives no action callbacks.
- `apps/web/src/tour.css`: responsive cards and launcher, matching normal/hover/pressed/focus palettes. The overlay blocks interactions until the user deliberately returns to the task.
- `tests/e2e/tour.spec.ts` and `support/tour.ts`: T20 opt-in/keyboard/mobile/missing-target regressions and a complete guided synthetic journey. Learning/pausing/finishing sends no mutation; real app buttons do the work.

The `guided-tour` Playwright project uses a separate fresh fixture server from the existing `chromium` project. With `E2E_PORT=4443`, its default port is 4543; override with `E2E_TOUR_PORT` when necessary. Both ports must be distinct and free. An occupied server fails rather than stopping or reusing an operator app. Build first, then run `E2E_PORT=4443 npm run test:e2e` to exercise both projects. Screenshots remain ignored and must be retained privately. No live provider, signer or production capability is certified by the tour.

Sonner’s published `sonner/dist/styles.css` is bundled as a normal same-origin CSS asset. `apps/web/build/sonner-styles.ts` removes only the redundant injected stylesheet call in the pinned published module; an unexpected layout fails the build. Keep this helper and the static CSS import together. Do not add `unsafe-inline` or alter backend CSP/authentication to enable a toast. After an upgrade, verify CSS/CSP, desktop/mobile dialogs, keyboard focus, deduplication and real expiry across workspace rerenders on an isolated fixture. The browser notice generator retains Sonner’s MIT text.
