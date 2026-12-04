# Preview Walkthrough and UI Guide

The preview is a synthetic journey that needs no accounts. The guide reads validated server state. A completed step is progress in the preview, not real sign-in, authorization, signing or settlement.

## Contents

- [Follow the Guide](#follow-the-guide)
- [Explore Other Paths](#explore-other-paths)
- [Code Map](#code-map)
- [Presentation Conventions](#presentation-conventions)
- [Workspace Layout and Sidebar](#workspace-layout-and-sidebar)
- [Notifications and Dialogs](#notifications-and-dialogs)
- [Guided Tour](#guided-tour)
- [Run Browser Tests](#run-browser-tests)

## Follow the Guide

1. Choose **Explore as Alice**. Her wallet already has a starting balance; adding test funds is optional.
2. Follow **Review a Payment**. Enter an exact amount, check the recipient, network, amount, fee and total, then choose **Simulate Authorization**.
3. Wait for the saved operation to confirm. The guide separates submission from confirmation and points unresolved results back to the existing record.
4. Choose **Continue as Bob**, then **View Activity** to see the incoming payment. Switching roles discards Alice's unsubmitted review.
5. **Receive** has a copy button with success and failure feedback. The address is a preview identifier, not an on-chain address.

## Explore Other Paths

**Switch Demo Role** changes the server-side preview session without clearing saved records. It exists only in the preview. The current role is disabled in the picker. Escape or **Close** dismisses the dialog, restores focus and sends no request. A failed change stays visible in the picker.

**Try Other Outcomes** in the payment form shows review, blocked, failed and unknown results. Funding is limited to 1,000 DEMO_USDC per request and 10,000 per member per run.

Amounts stay as decimal text and are never rounded through floating-point numbers. Inline guidance explains invalid precision; the server still checks amount, permissions, balance and policy. IDs and digests are under **Technical Details**.

Pending means saved and waiting for an outcome. Unknown means unresolved, neither failed nor successful. Refresh the existing operation before repeating an action. State is held in memory and resets when the API restarts.

## Code Map

- `apps/web/src/app/App.tsx`: builds the guide from the validated wallet, review, operation and activity data.
- `apps/web/src/features/payments/PaymentForm.tsx`: keeps the reviewed payment and the authorization control separate.
- `apps/web/src/app/demoRoles.ts`: role cards and their order. They grant nothing.
- `apps/web/src/components/Experience.tsx`: progress strip, continuation card, role picker, amount field, status help, confirmations and support details.
- `apps/web/src/components/amount.ts`: amount display and input guidance without precision loss.
- `apps/web/src/experience.css`: guide and dialog styles and the focus indicator.

Guide buttons may focus or prefill a form, change the preview role or request a read-only refresh or receipt. They never prepare, approve, sign or submit a payment. Keep preview controls out of the sandbox interface.

## Presentation Conventions

Headings, buttons, dialog titles, disclosure controls, walkthrough steps and browser tab titles use Title Case. Short words such as "a", "the", "as", "of" and "to" stay lower case inside a title. Acronyms such as XKOVA, SPS and API keep their case. Descriptions use sentence case. User-entered text, amounts, addresses and IDs are shown as entered.

`apps/web/src/style.css` gives each button variant a complete palette (`--button-bg`, `--button-hover-bg`, `--button-active-bg`, `--button-color`, `--button-border`) so text stays readable in every state. Disabled controls use a neutral surface and a not-allowed cursor; hover and pressed styles apply only to enabled buttons. Red marks destructive confirmations, amber marks unresolved or review states and green marks confirmed states, always with text.

`tests/e2e/presentation.spec.ts` checks text contrast (at least 4.5:1), field borders (3:1), hover and pressed states, disabled styling, focus outlines (3:1), reduced motion and narrow dialogs. These checks supplement visual review and axe.

## Workspace Layout and Sidebar

The progress strip sits above the workspace and has no button. The single **Continue the Demo** card follows the forms, saved records and review. Role changes move focus to the new workspace heading.

`apps/web/src/components/DemoGuide.tsx` fills the sidebar with the outcome, the flow, the current role, who does what and a key concept. The sidebar is open on desktop and collapses at 850px or narrower, where **About This Demo** opens it from the keyboard.

## Notifications and Dialogs

`apps/web/src/components/Notifications.tsx` wraps Sonner 2.0.8 (exact pin). Routine role changes, refreshes and navigation stay quiet. Meaningful requests show one progress and outcome notice; progress appears only after 600 ms. Field guidance stays inline.

Errors stay until dismissed. Success and information notices close after 4.5 seconds on screen, pausing on hover or focus. Up to three notices show at once and repeated errors are merged. Dismissed requests do not bring their notices back. A role change clears the previous role's notices. No notice retries an action or treats a request acknowledgment as settlement.

Notices stack at the bottom right and fit narrow screens. Inside an open native dialog, they move into that dialog so they stay above the backdrop without covering its heading or close button. Errors offer **View Details** with recovery guidance and an optional support request ID in a read-only dialog; Escape or **Close** returns focus. Never pass tokens, cookies, proofs, raw responses or stack traces to this component.

Selecting an activity row opens **Operation Detail** in a read-only dialog.

Sonner's published stylesheet is bundled as a same-origin CSS file. `apps/web/build/sonner-styles.ts` removes only the module's duplicate stylesheet injection and fails the build if the module layout changes. Do not add `unsafe-inline` to the Content Security Policy. After a Sonner upgrade, check CSS, desktop and mobile dialogs, focus, merging and expiry.

## Guided Tour

**Start Guided Tour** on the welcome page or below the workspace starts an opt-in tour built with TourKit React 0.2.0 (exact pin). It starts from the current saved state and never resets the demo.

**Next** and **Back** explain the current task. **Try This Step** closes the tour and focuses the real control; you then take the action. When the saved state changes, the next chapter opens, including role handoffs. Pending and unknown chapters are available through **Resume Guided Tour**. No tour button signs in, approves, funds, submits, retries or grants permission. **Finish Guided Tour** only ends the tour.

**Pause Tour**, Escape and **End Tour** are always available. Reloading ends the tour without clearing saved records. Missing targets show an error notice instead of skipping a step. The card fits 390px screens and honors reduced motion. The tour is held in memory, with no analytics, recording, AI service, local storage or outside requests.

- `apps/web/src/app/tour.ts`: chapters, text and targets derived from safe state.
- `apps/web/src/components/DemoTour.tsx`: TourKit provider, card, lifecycle, launcher and focus handoff. It receives no action callbacks.
- `apps/web/src/tour.css`: card and launcher styles.
- `tests/e2e/tour.spec.ts`: tour tests and a full guided journey.

The card keeps TourKit placement inside the viewport for large or edge highlights; keep this test when upgrading.

## Run Browser Tests

```sh
npm run build
E2E_PORT=4443 npm run test:e2e
```

The default port is 3443, so the override lets the preview keep running. The guided tour tests use `E2E_TOUR_PORT` (default `E2E_PORT + 100`, so 4543 here). Both ports must be free; the tests never stop or reuse a server. Desktop and 390px layouts, keyboard use and axe are covered. They do not cover every browser, assistive technology, physical device or live provider. See [testing](testing.md).
