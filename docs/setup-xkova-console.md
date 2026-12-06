# XKOVA Console Setup

This page covers the XKOVA Console resources the sandbox entry needs: a sandbox workspace, an API key, a member authentication application and its origin and callbacks. The preview needs none of them.

For the local application, use Node.js 26.14.0 and its bundled npm 11.21.3.

## Contents

- [Workspace and API Key](#workspace-and-api-key)
- [Member Authentication Application](#member-authentication-application)
- [Member Enrollment](#member-enrollment)
- [Product Settings](#product-settings)

## Workspace and API Key

1. Create or select a Console tenant and sandbox workspace that you own for development. Check that the Console shows the right account and workspace before you continue. Keep personal and unrelated tenants out of testing.
2. Under **Settings → Account Security**, register your sign-in passkey, save the recovery codes privately, and acknowledge them. When the Console asks you to approve a protected action, use the same passkey.
3. Open **Team → Roles** and create a custom role with the exact permissions required for this integration. Use the operation-level authorizations in the [customer API reference](https://docs.xkova.com/reference.html) to check the required permission for each SDK call.
4. Open **Settings → API Keys** and choose **New API Key**. Create a dedicated, named, expiring sandbox API key for each provider application and store the `xkv_test_` value on the server. Grant only what the integration uses, including `member_auth` for registration and enrollment. Do not use wildcard grants. No API key or Console session belongs in the member browser. Select the custom role and required resource scopes, then review the effective permissions in the key preview before creating it. Roles grant permissions and scopes narrow them. Keep keys on the server.
5. Before binding the product key to the application, call `GET /v1/me/scopes` on your sandbox API origin with the key as the server's bearer credential. Use a product key without `workforce_auth` for this check.

### Runtime Key Permissions

| Credential                    | Required Grants                                                               | SDK Calls                                                                                   |
| ----------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Member application key        | `member_auth` protocol scope                                                  | `enrollExternalMember` and proof, refresh, and sign-in exchange calls                       |
| Member application key        | `payment.create`, `payment.read`, and `payment.cancel` in the `payment` scope | `payments.create`, `payments.retrieve`, `payments.recovery`, and `payments.cancelForMember` |
| Member application key        | `ramp.onramp.create` in the `ramp` scope                                      | `ramps.createFunding`                                                                       |
| Optional webhook observer key | `payment.read` in the `payment` scope                                         | `payments.retrieve` for each observed payment                                               |

Member self-service wallet and transaction reads use a member session. The reference marks `ramps.getFunding` and `workspaces.retrieve` as tenant reads with a planned read permission. Review their authorization entries again when preparing a new release.

## Member Authentication Application

Members sign in through your own provider. Staff and Console operators use separate sign-in, and staff sign-in is not member enrollment.

Create an OIDC application under **Settings → Member Authentication**. You can also use the SDK's `tenant.configureOidcApplication`, `tenant.listMemberAuthApplications` and the origin and redirect registration methods, with their published request types.

- Check that the workspace has the `byo_oidc` entitlement and the required grants. Selecting a sandbox does not enable it by itself.
- Set the exact issuer, audience (your client ID), JWKS URI, `RS256` and `authorization_nonce` proof binding.
- Register the browser origin and each callback in use with purpose `authorization_result`. The defaults are `APP_ORIGIN/api/auth/{provider}/callback` and `APP_ORIGIN/api/actions/{provider}/callback`. With `actionCallbackMode: "shared-login"`, register only the sign-in callback. See [callback modes](live-integration.md#callback-modes). Do not use wildcards.
- After your last change, read back the configuration version and put it in the provider file.
- Keep the publishable key, application ID and configuration version with the right workspace and API key. The publishable key selects the application; it grants nothing.

Record the workspace, API key, issuer, client ID, JWKS URI and application values privately.

## Member Enrollment

The starter enrolls members with `XKOVAMemberBffClient.enrollExternalMember`, called from the SDK's `ensureMemberEnrollment` hook in `completeAuthorizationCallback`. No other enrollment endpoint is used.

The hook runs only after the verified provider proof is saved. The server checks the signed proof again, then enrolls that subject with the application's configuration version and a stable idempotency key:

```ts
// Server-only. These values come from the verified, saved sign-in and the
// reviewed registration, never from the browser.
const enrollment = await auth.enrollExternalMember({
  externalSub: verifiedSubject,
  applicationConfigVersion: observedConfigVersion,
  idempotencyKey: retainedEnrollmentKey,
});
```

Enrollment alone creates no session, wallet signature or staff access. A session cookie is issued only after the proof exchange returns the same member. If the provider response was lost before the proof was saved, the member signs in again. Providers are never linked by email. See the [code](../apps/api/src/sandbox/member-auth.ts).

## Product Settings

Before the wallet and payment journey, check your sandbox's consent and verification requirements, wallet setup, eligible networks and assets, fee schedule and funding limits. The starter reads these from the API and does not change your environment.

Fresh authorization, wallet signing and settlement are separate steps. A sign-in, a ready wallet or a signing URL does not complete any of them.

See [configuration](configuration.md), [sandbox setup](live-integration.md) and the [member integration guide](https://docs.xkova.com/embedded-member.html). Keep setup screenshots free of codes, recovery screens and secrets.
