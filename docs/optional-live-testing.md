# Optional Live Testing

Live tests run the starter against real Auth0 or Cognito and an XKOVA sandbox. They are optional and are not part of public CI. Contributor and fork tests never need credentials. Rerun the affected journey when a change touches provider settings, SDK or API contracts, sessions, permissions, storage, signing or payments. `npm run test:live` only prints a note and exits 2.

## What to Check

1. Sign-in and callback for each provider you enable, with the right issuer, subject, tenant and application, session refresh and expiry, and sign-out followed by refused requests. A provider sign-in alone does not cover this.
2. The full journey: sign in, check the member and tenant, set up or read the wallet and an eligible asset, fund the wallet, save a payment review, complete fresh authorization and hosted signing, then read the confirmed payment and the recipient's activity.
3. The other features: policies and consents, verification reads, funding and review recovery, payment cancellation and signed payment events if enabled.
4. Refusals: wrong identity, another member's resources, replayed callbacks, CSRF and Origin failures. Unknown work must stay blocked.

Check the API state, real signatures and confirmed settlement. A pending response, a signing URL, a test double or a preview screenshot is not a live result.

## Procedure

1. Record the commit, lockfile, runtime and SDK versions and the environment.
2. Use a dedicated test tenant and sandbox workspace and free provider features. Keep personal and customer accounts out.
3. Follow [Console setup](setup-xkova-console.md), the [Auth0](providers/auth0.md), [Cognito](providers/cognito.md) or [other OIDC](providers/oidc.md) guide, [configuration](configuration.md) and [sandbox setup](live-integration.md). Keep issuer, client, callback and application values in private files.
4. Run `npm run check`, `npm test` and `npm run test:db` first.
5. Use the provider's hosted sign-in, the app's own session and normal UI actions. Reconcile unknown operations before starting another one. Never fill a live failure with preview data.
6. Repeat with each provider's own registration. Never copy sessions, proofs or operations between environments.

## Screenshots and Results

Mask hosted sign-in inputs and identifying text. Leave out one-time codes, recovery codes, passkey enrollment and secrets. Turn off traces and video around sign-in. Keep credentials and live files outside this repository. Record pass, fail, blocked or not run separately for sign-in, wallet access, fresh authorization, signing and settlement. A virtual authenticator does not show how a physical device behaves.

See [testing](testing.md) and [compatibility](compatibility.md).
