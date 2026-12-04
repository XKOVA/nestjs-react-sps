# Amazon Cognito Setup

This page sets up an Amazon Cognito user pool to sign members in to the starter's sandbox entry. Use your own user pool, test users and XKOVA sandbox. The starter exchanges the authorization code on its server. Wallet setup and signing happen on XKOVA-hosted pages.

Status: Tested with Amazon Cognito for member sign-in and the full payment journey in an XKOVA sandbox environment on Avalanche Fuji.

## Contents

- [Configure Cognito](#configure-cognito)
- [Callback URLs](#callback-urls)
- [Configure XKOVA and the Starter](#configure-xkova-and-the-starter)
- [Configure Fresh Authorization](#configure-fresh-authorization)
- [Check the Full Journey](#check-the-full-journey)

## Configure Cognito

1. Create or select a user pool. Set up its domain and managed login, on a feature plan that supports the sign-in and fresh authorization factors you need.
2. Create a confidential app client with a client secret. Enable your identity provider on the client, the Authorization Code grant and the `openid email profile` scopes. The starter sends S256 PKCE and posts the client secret to the token endpoint from its server.
3. Add the callback URLs below to the app client.
4. Use the user pool issuer, `https://cognito-idp.REGION.amazonaws.com/USER_POOL_ID`, and the `jwks_uri` from its discovery document. The audience is the app client ID. The managed login domain hosts the sign-in pages and OAuth endpoints; it is not the issuer.

References: [Cognito managed login](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-managed-login.html), [authorization endpoint](https://docs.aws.amazon.com/cognito/latest/developerguide/authorization-endpoint.html)

## Callback URLs

| Purpose                      | URL                                                   |
| ---------------------------- | ----------------------------------------------------- |
| Sign-in callback             | `https://localhost:5443/api/auth/cognito/callback`    |
| Fresh authorization callback | `https://localhost:5443/api/actions/cognito/callback` |
| Browser origin (XKOVA only)  | `https://localhost:5443`                              |

By default, register both callbacks. To use one callback for both purposes, set `"actionCallbackMode": "shared-login"` in the provider record and register only the sign-in callback.

Use the same scheme, host, port and path at Cognito and at XKOVA. If you change the origin, update both registrations and `APP_ORIGIN` together. The starter does not redirect to Cognito's sign-out endpoint, so no sign-out URL is needed.

## Configure XKOVA and the Starter

In your XKOVA sandbox, create an OIDC application under **Settings → Member Authentication**. Register the browser origin and each callback in use with purpose `authorization_result`. The issuer, audience, JWKS URI, RS256, nonce binding (`authorization_nonce`), workspace and final configuration version must match the provider record in `OIDC_CONFIG_FILE`. Members are bound to the provider and subject, never to an email address.

Use two separate member accounts, one to send and one to receive, so you can check that each sees only their own payments.

The [sandbox setup guide](../live-integration.md) covers the remaining server variables, the database migration, HTTPS and the start command. Keep real values in private files outside Git or in a secret store.

## Configure Fresh Authorization

Set up and enroll the factors your XKOVA action policy requires. When the policy requires an ACR, the starter sends it as `acr_values` and checks the signed `acr` claim, the required `amr` values and the sign-in time. Use claims your pool and client actually issue. AWS documents password plus TOTP as the default `urn:cognito:loa:4` level. The default `urn:cognito:loa:3` level can cover methods other than a passkey, so check the `amr` claim when the policy requires a specific factor.

Reference: [Cognito step-up claims](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-user-pools-step-up-authentication.html)

## Check the Full Journey

In an ordinary browser, sign in as the sender and as the recipient. Set up or read the wallet, add sandbox funds, review a payment, complete fresh authorization and hosted signing, wait for settlement and sign out. Check that a cancelled or insufficient verification keeps the saved payment and does not open a signing page. A successful sign-in confirms only the sign-in step.
