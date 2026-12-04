# Optional Live Testing

Live checks against real Auth0/Cognito and an XKOVA sandbox are optional, change-based checks. They are not part of public CI, and contributor or fork tests stay credential-free. Rerun the affected journey when a change touches provider settings, SDK/API contracts, sessions, authority, persistence, signing or payment behavior. `npm run test:live` only reports that no live driver runs and exits 2.

## What to Verify

1. Real login and callback for each provider you enable, with exact issuer, subject, tenant and application binding, session refresh/expiry and logout with protected-route denial. Provider login alone does not complete this.
2. The example journey: sign in, verify the member and tenant, provision/read the canonical wallet and eligible asset, fund the owned sandbox wallet, freeze a payment review, complete fresh authorization and hosted signing, then read the confirmed payment and recipient activity.
3. Targeted checks for the remaining capabilities: policies/consents and verification reads, funding/review recovery, payment cancellation and optional signed event reconciliation if enabled.
4. Refusals: wrong identity, other member's resources, replayed callbacks, CSRF/Origin failures. Unknown work must stay fenced.

Assert authoritative API state, real signatures and confirmed settlement. Pending acknowledgments, a signing URL, doubles and synthetic preview screenshots are not live results.

## Procedure

1. Record the commit, lockfile, runtime/SDK versions and environment you test.
2. Use a dedicated test tenant and sandbox workspace. Keep personal and customer accounts out. Use free provider features.
3. Follow [Console setup](setup-xkova-console.md), [Auth0](providers/auth0.md) or [Cognito](providers/cognito.md), [configuration](configuration.md) and [sandbox setup](live-integration.md). Keep issuer, client, callback and application values in private files.
4. Run `npm run check`, `npm test` and `npm run test:db` first.
5. Use genuine hosted login, the application's BFF session and normal UI actions. Reconcile unknown operations before another mutation; never fill a live failure with preview fixtures.
6. Repeat with each provider's own registration. Never copy sessions, proofs or operations between environments.

## Screenshots and Results

Mask hosted-login inputs and identifying text. Omit OTPs, recovery codes, passkey enrollment and one-time secrets. Keep traces and videos disabled around authentication. Store credentials and live artifacts outside this repository. Record pass, fail, blocked or not run for each capability separately: login, wallet access, fresh authorization, signing and settlement. Virtual WebAuthn does not certify physical-device behavior.

See [testing](testing.md) and [compatibility](compatibility.md).
