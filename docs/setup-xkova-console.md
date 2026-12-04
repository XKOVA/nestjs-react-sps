# XKOVA Console Setup

The public server SDK includes external OIDC enrollment. This starter's normal entry point is synthetic preview; the separate sandbox entry composes the real member BFF, frontend and wallet/payment journey against your own Console resources. Live checks are [optional](optional-live-testing.md).

## Owned Sandbox and Credentials: S01–S05

1. Create or select a dedicated developer-owned Console tenant and sandbox workspace. Check the exact operator and selected workspace; an authenticated heading/loading shell is insufficient. Keep unrelated tenants and personal accounts out of tests.
2. Complete normal email/passkey/recovery setup and any governance approval holds. Keep credentials and recovery material private.
3. Create a dedicated sandbox API principal for each provider application and save its `xkv_test_` credential server-side. Use minimum grants verified against the actual published operations, with `member_auth` for the relevant registration/enrollment capabilities. No wildcard grants, Console sessions or API secrets belong in the member browser.
4. Use [Auth0 Free](providers/auth0.md) or [Cognito](providers/cognito.md) confidential web clients, with genuine code/PKCE/nonce validation. Register only implemented exact HTTPS origins/callbacks, never wildcards. The preview exposes no live callback. The explicit `start:sandbox` composition defaults to `/api/auth/{provider}/callback` and separate `/api/actions/{provider}/callback` on its configured `APP_ORIGIN`. Optional per-provider `actionCallbackMode: "shared-login"` uses the login URI for both, with server-stored purpose dispatch. Follow [sandbox setup](live-integration.md), choose the mode before new flows, and read back final application versions after allowlist changes.
5. Record the final workspace, principal, issuer, audience/client ID, JWKS URI and application selectors privately. Do not downgrade assurance to make setup pass.

## Member Identity Providers: S06

Use the Console **Member Auth / Identity Providers** capability for customer/member trust, where available in the selected deployment. Institution staff and Console operators use separate authority; Staff SSO is not member enrollment.

The published customer SDK provides `tenant.configureOidcApplication`, `tenant.listMemberAuthApplications`, origin and redirect registration/readback. If using those APIs, follow the exact published request types rather than a private Console endpoint. Current trust is scoped to a dedicated API principal; do not overwrite another provider's registration.

- Verify the sandbox's `byo_oidc` entitlement and required grants. Sandbox selection alone does not establish entitlement.
- Pin the exact issuer, audience, JWKS URI, `RS256` and `authorization_nonce` proof binding. Do not infer equivalence from email.
- Register the exact browser origin and authorization-result callback, with their documented purposes. Read back the final application configuration version after all changes.
- Keep the publishable key, application ID and observed configuration version bound to the correct workspace/principal. A publishable key is a selector, not authority.
- Keep action authorization disabled until an actual supported fresh-action profile is qualified. A recent login, readiness response or signing URL is not signing authority.

## External Enrollment: S07

The published SDK exposes `XKOVAMemberBffClient.enrollExternalMember` and `completeAuthorizationCallback`'s optional `ensureMemberEnrollment` hook. No legacy administrative/JIT endpoint is needed or supported by this starter.

The [actual BFF implementation](../apps/api/src/sandbox/member-auth.ts) uses the hook **after durable provider-proof staging**. It revalidates the signed proof, exact issuer/audience/nonce/subject/time, then enrolls that verified subject using the observed application configuration version and the helper's stable enrollment idempotency key. Enrollment by itself creates no browser session, wallet signature or staff grant. Proof exchange must establish the matching returned member before a first-party session is issued.

The released enrollment RPC fields are:

```ts
// Server-only field example. These variables come from the verified/staged flow,
// reviewed registration and retained operation; none comes from a browser member selector.
const enrollment = await auth.enrollExternalMember({
  externalSub: verifiedSubject,
  applicationConfigVersion: observedConfigVersion,
  idempotencyKey: retainedEnrollmentKey,
});
```

For this starter, follow the implemented hook rather than invoking enrollment before proof validation. Checkpoints must survive subsequent RPC errors. Recover with the same staged proof and operation identity. If the provider response was lost before a proof checkpoint existed, do not redeem its one-use code again; deliberately start a fresh login. Never auto-link providers by email or create an unbound record as a workaround.

## Product Prerequisites: S08–S10

Before the real wallet/payment journey, verify the selected sandbox's actual consent/verification requirements, canonical wallet lifecycle, eligible network/asset catalog, fee schedule, recipient authority and bounded funding configuration. Use authoritative reads and supported member operations. The separate sandbox product composition implements these paths. No test or source change registers or changes your environment automatically.

Fresh action authorization, controlled wallet signing and confirmed settlement are separate capabilities. No local fixture, login pass or readiness projection substitutes for them.

Use [configuration](configuration.md), [integration status](live-integration.md), and the [public member guide](https://docs.xkova.com/embedded-member.html) for current fields and boundaries. Keep safe setup screenshots separate from private authentication state; omit OTP/recovery/credential displays and never include secrets in reports.
