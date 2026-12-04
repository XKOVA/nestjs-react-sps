# Auth0 Setup

This page sets up Auth0 to sign members in to the starter's sandbox entry. Use your own Auth0 tenant, test users and XKOVA sandbox. The starter exchanges the authorization code on its server. Wallet setup and signing happen on XKOVA-hosted pages.

Status: Tested with Auth0 for member sign-in and the full payment journey in an XKOVA sandbox environment on Avalanche Fuji.

## Contents

- [Configure Auth0](#configure-auth0)
- [Callback URLs](#callback-urls)
- [Configure XKOVA and the Starter](#configure-xkova-and-the-starter)
- [Configure Fresh Authorization](#configure-fresh-authorization)
- [Check the Full Journey](#check-the-full-journey)

## Configure Auth0

1. Create a **Regular Web Application**. Enable the database connection or identity provider your members use.
2. Allow the callback URLs below. Use the Authorization Code grant. The starter sends S256 PKCE and requests `openid email profile`.
3. Set token endpoint authentication to **Client Secret Post**. Use RS256 for ID tokens. Keep the client secret on the server.
4. Use the exact issuer from OIDC discovery, including the trailing slash. For `https://YOUR_TENANT.auth0.com/`, discovery is at `https://YOUR_TENANT.auth0.com/.well-known/openid-configuration`. Copy its `jwks_uri`. The audience is the application's client ID.

Reference: [Auth0 application setup](https://auth0.com/docs/get-started/auth0-overview/create-applications)

## Callback URLs

| Purpose                      | URL                                                 |
| ---------------------------- | --------------------------------------------------- |
| Sign-in callback             | `https://localhost:5443/api/auth/auth0/callback`    |
| Fresh authorization callback | `https://localhost:5443/api/actions/auth0/callback` |
| Browser origin (XKOVA only)  | `https://localhost:5443`                            |

By default, register both callbacks. To use one callback for both purposes, set `"actionCallbackMode": "shared-login"` in the provider record and register only the sign-in callback.

Use the same scheme, host, port and path at Auth0 and at XKOVA. If you change the origin, update both registrations and `APP_ORIGIN` together. The starter does not redirect to Auth0's sign-out endpoint, so no sign-out return URL is needed.

## Configure XKOVA and the Starter

In your XKOVA sandbox, create an OIDC application under **Settings → Member Authentication**. Register the browser origin and each callback in use with purpose `authorization_result`. The issuer, audience, JWKS URI, RS256, nonce binding (`authorization_nonce`), workspace and final configuration version must match the provider record in `OIDC_CONFIG_FILE`. Members are bound to the provider and subject, never to an email address.

Use two separate member accounts, one to send and one to receive, so you can check that each sees only their own payments.

The [sandbox setup guide](../live-integration.md) covers the remaining server variables, the database migration, HTTPS and the start command. Keep real values in private files outside Git or in a secret store.

## Configure Fresh Authorization

If the XKOVA action policy requires the `phr` (passkey) method, enable **New Universal Login**, **Identifier First** and **Passkeys** on the application's database connection. Each member needs a passkey available in their browser. A password sign-in can start a session but does not meet a `phr` requirement for signing.

Reference: [Auth0 passkey policy](https://auth0.com/docs/authenticate/database-connections/passkeys/configure-passkey-policy)

If the application has several connections, set `actionConnection` to the exact name of the connection that provides the required sign-in. The starter adds it only to fresh authorization requests.

## Check the Full Journey

In an ordinary browser, sign in as the sender and as the recipient. Set up or read the wallet, add sandbox funds, review a payment, complete fresh authorization and hosted signing, wait for settlement and sign out. Check that a cancelled or insufficient verification keeps the saved payment and does not open a signing page. A successful sign-in confirms only the sign-in step.
