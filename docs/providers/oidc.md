# Other OIDC Providers

This page lists what the starter's server requires from an OpenID Connect provider. Use it to judge whether a provider such as Okta or Microsoft Entra ID can sign members in to the sandbox entry.

Status: Tested with Auth0 and Amazon Cognito. The `oidc` provider ID is covered by automated tests with a simulated provider only. Okta, Microsoft Entra ID and every other real provider are not tested.

## Contents

- [Provider ID](#provider-id)
- [Client Settings](#client-settings)
- [Callback URLs](#callback-urls)
- [Sign-In Request](#sign-in-request)
- [ID Token Checks](#id-token-checks)
- [Fresh Authorization](#fresh-authorization)
- [XKOVA Console Settings](#xkova-console-settings)
- [Not Tested](#not-tested)

## Provider ID

Each record in the server-only provider file has an `id`:

- `auth0` for Auth0.
- `cognito` for Amazon Cognito.
- `oidc` for any other OpenID Connect provider, such as Okta or Microsoft Entra ID.

The file holds one to three records, one per ID. The ID sets the callback paths and cookie names. The sign-in and token checks below are the same for every ID. The only provider-specific option is `actionConnection`, which applies to Auth0.

The sign-in button for the `oidc` record reads "Sign In With Single Sign-On". To show your provider's name instead, change `providerName` in `apps/web/src/app/SandboxApp.tsx`.

## Client Settings

| Setting                    | Value the code uses                                            |
| -------------------------- | -------------------------------------------------------------- |
| Application type           | Confidential web application with a client secret              |
| Grant                      | Authorization code                                             |
| PKCE                       | Required, method `S256`                                        |
| Token endpoint auth method | `client_secret_post`                                           |
| Scopes                     | `openid email profile`                                         |
| ID token signing algorithm | `RS256` only                                                   |
| Issuer                     | HTTPS, and exactly equal to the `issuer` in the discovery file |
| JWKS                       | HTTPS, same origin as the issuer                               |

The server loads `ISSUER/.well-known/openid-configuration` at startup. It stops if the discovered issuer differs from the configured `issuer`, or if the discovered `jwks_uri` differs from the configured `jwksUri`, is not HTTPS or is on another origin. The client secret stays on the server. Email is never used to identify or link members.

## Callback URLs

The starter's origin is `APP_ORIGIN`, for example `https://localhost:5443`. `PROVIDER_ID` is the record's `id`. For the `oidc` record, the sign-in callback is `APP_ORIGIN/api/auth/oidc/callback`.

| Mode                                          | Sign-in callback                           | Fresh authorization callback                  |
| --------------------------------------------- | ------------------------------------------ | --------------------------------------------- |
| `dedicated` (default when the field is unset) | `APP_ORIGIN/api/auth/PROVIDER_ID/callback` | `APP_ORIGIN/api/actions/PROVIDER_ID/callback` |
| `shared-login`                                | `APP_ORIGIN/api/auth/PROVIDER_ID/callback` | Same as the sign-in callback                  |

Set the mode with `actionCallbackMode` in the provider record. Register each callback exactly, with the same scheme, host, port and path, at the provider and at XKOVA. The starter does not call the provider's sign-out endpoint, so no sign-out return URL is needed.

## Sign-In Request

The authorization request contains:

- `response_type=code`
- `scope=openid email profile`
- `redirect_uri`, the exact sign-in callback
- `state` and `nonce`, created and stored by the XKOVA SDK
- `code_challenge` and `code_challenge_method=S256`
- `max_age=300`

Because `max_age=300` is always sent, the provider must return an `auth_time` claim and must sign the user in again when the last sign-in is more than five minutes old. If the provider returns an `iss` parameter on the callback (RFC 9207), it is checked against the issuer.

## ID Token Checks

The server exchanges the code with the client secret and PKCE verifier, then checks the ID token:

- Signature is `RS256` and verifies against the provider's JWKS.
- `iss` equals the configured issuer. `aud` contains the client ID.
- `sub`, `iss`, `aud`, `exp`, `iat` and `nonce` are present.
- `nonce` equals the value stored for this sign-in.
- `iat` and `auth_time` are no more than 300 seconds old, with 5 seconds of clock tolerance.
- `sub` is at most 255 characters.
- If `azp` is present, it equals the client ID. If `aud` lists more than one audience, `azp` is required.
- If `token_use` is present, it equals `id`.
- If `acr` is present, it is a non-empty string. If `amr` is present, it is an array of at most 20 non-empty strings.

The member is identified by the issuer and `sub`. Two providers with the same `sub` are separate members.

## Fresh Authorization

Before a payment is signed, the starter asks the provider for a new sign-in. XKOVA returns the action policy: a maximum age and any required `acr` and `amr` values. The request adds:

- `prompt=login`
- `max_age`, set to the policy's maximum age
- `acr_values`, when the policy requires an ACR
- `connection`, only for Auth0 when `actionConnection` is set

The returned ID token must pass every sign-in check above, plus:

- `auth_time` is within the policy's maximum age.
- `acr` is one of the required values, when the policy requires one.
- `amr` contains every required method. When `phr` (passkey) is required and missing, the starter shows a passkey-required message and keeps the saved payment.
- `sub` matches the member who is signed in.

Find out which `acr` and `amr` values your provider issues before you set the XKOVA action policy.

## XKOVA Console Settings

Create an OIDC member authentication application in your XKOVA sandbox. At startup the server reads it back and stops unless all of these match:

- Status is active, in the workspace set by `XKOVA_WORKSPACE_ID`.
- Provider kind is OIDC.
- Issuer, JWKS URI, audience (the client ID), provider namespace, publishable key and configuration version match the provider record.
- Proof binding mode is `authorization_nonce`.
- The only allowed JWT algorithm is `RS256`.
- `APP_ORIGIN` is an allowed origin.
- Each callback in use is registered with purpose `authorization_result`.

The provider record also holds the XKOVA application ID and a sandbox API key that starts with `xkv_test_`. See [Console setup](../setup-xkova-console.md) and the [sandbox setup guide](../live-integration.md).

## Not Tested

Okta, Microsoft Entra ID and other real providers have not been run with this starter. The automated tests sign a member in through the `oidc` record with a simulated provider; they do not show that a real provider meets these requirements. Before you rely on one, check:

- It issues `auth_time` and honors `max_age` and `prompt=login`.
- It accepts `client_secret_post` and `S256` PKCE.
- Its JWKS is on the same origin as its issuer.
- It issues the `acr` or `amr` values your action policy requires.
- The full journey works with your own accounts: sign-in, wallet setup, funding, payment review, fresh authorization, hosted signing, settlement and sign-out.
