# Troubleshooting

Share only sanitized details when asking for help: status code, error code and request ID. Never share tokens, secrets or cookies.

## Contents

- [Preview and Local Setup](#preview-and-local-setup)
- [Sandbox Setup](#sandbox-setup)
- [Sandbox Sign-In and Sessions](#sandbox-sign-in-and-sessions)
- [Sandbox Payments and Recovery](#sandbox-payments-and-recovery)

## Preview and Local Setup

| Symptom                            | What to do                                                                                                              |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Preview refuses to start           | Open a clean shell without exported provider or XKOVA variables. No `.env` file is needed.                              |
| Default entry rejects sandbox mode | Use `npm run start:sandbox` with your sandbox configuration.                                                            |
| Browser certificate warning        | The localhost certificate is self-signed. Accept it locally or use your own; see [configuration](configuration.md).     |
| Port 3443 in use                   | Stop your own starter or set a matching `PORT` and `APP_ORIGIN`. Tests refuse a port that is in use.                    |
| 401                                | The session expired, was signed out or the server restarted. Choose a preview user again.                               |
| 403 on an action                   | Use the configured HTTPS origin. Refresh the session to renew the CSRF value, then retry.                               |
| 409 on retry                       | The input changed, the review expired or funds changed. Check the existing operation and create a new review if needed. |
| 429                                | Wait for `Retry-After`. Preview rate limits are per process only.                                                       |
| Pending or unknown outcome         | Refresh the existing operation. A timeout is not a failure; do not create another payment.                              |
| Preview balance held               | Expected for review and unknown outcomes. A restart resets all preview data.                                            |
| Docker unavailable                 | Database tests did not run. Start Docker yourself; the starter does not manage it.                                      |

## Sandbox Setup

| Symptom                                    | What to do                                                                                                                                                                |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Startup stops at the registration check    | Read back the origin, both callbacks and the configuration version at XKOVA, and compare them with the provider file. Update the file yourself if the change is expected. |
| Issuer, audience or callback mismatch      | Compare the discovered issuer, client ID and HTTPS callback with the provider and XKOVA registrations.                                                                    |
| Provider sign-in works but no XKOVA member | Check the enrollment grants, application ID, version, provider namespace and issuer. Members are never linked by email.                                                   |
| Wrong publishable key or missing grants    | Check that the API key, application and workspace belong together.                                                                                                        |
| Approval hold or missing entitlement       | Ask your XKOVA contact for access. Do not work around approvals.                                                                                                          |
| Wallet admission fails                     | Confirm the application's member wallet settings with your XKOVA contact. Keep the same identity and environment.                                                         |

## Sandbox Sign-In and Sessions

| Symptom                                                                 | What to do                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 401 `SESSION_ENDED`                                                     | XKOVA ended the member session. The server deleted the local session and cleared the cookie. Sign in again.                                                                                                                                                                                                                                  |
| Session ends sooner than expected                                       | A member session lasts as long as the provider's ID token and never more than 60 minutes. Refresh cannot extend it. `expiresAt` and the cookie show the real end. For a longer session, raise the ID token lifetime at the provider. The server refreshes at most once every 30 seconds, and stops once a refresh shows the end cannot move. |
| Sign-in works but signing is unavailable                                | Fresh authorization and signing are separate steps. Check that the provider issues the claims the action policy requires.                                                                                                                                                                                                                    |
| Fresh authorization asks you to sign in again first                     | The session was created before the subject hash was stored. Sign out and sign in.                                                                                                                                                                                                                                                            |
| Fresh authorization has another subject or misses a required ACR or AMR | Stop and use the same identity with the required factor.                                                                                                                                                                                                                                                                                     |

## Sandbox Payments and Recovery

| Symptom                                                       | What to do                                                                                                                                                                 |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unknown payment or funding creation                           | Open the saved review or request and recover it with the saved key. Check activity. Never create a replacement from an error message.                                      |
| Fee or intent digest changed                                  | Refresh and review the current amounts, recipient and asset before authorizing again.                                                                                      |
| 503 `WALLET_MONITORING_NOT_READY`                             | Wallet monitoring on that chain is behind. Wait for `Retry-After`, refresh readiness and act again.                                                                        |
| 503 `LOCAL_STATE_BUSY`                                        | The server could not reach its own PostgreSQL in time. This says nothing about XKOVA. Wait 2 seconds (`Retry-After`), refresh and retry.                                   |
| 503 `UPSTREAM_UNAVAILABLE`                                    | XKOVA reported `service_unavailable`. Wait for `Retry-After`, then refresh.                                                                                                |
| "Connection ended before the result arrived"                  | The browser waited 60 seconds for an action (20 for a read; the server's XKOVA limit is 55). The UI re-read the saved record and shows its real state. Nothing was resent. |
| `request_abandoned` with `failure: client_aborted` in the log | The browser left or cancelled the request before the XKOVA call finished. This is not an XKOVA failure.                                                                    |
| Signed events stop after repeated read failures               | Check the payment and the local `webhook_inbox` attempt count. After five failures the event is set aside. Fix the cause, then reset only that row if appropriate.         |
