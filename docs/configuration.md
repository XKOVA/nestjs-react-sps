# Configuration

The app reads process environment only; no automatic `.env` loading. Vite uses `envDir: false` and no `VITE_*` values. Preview refuses live/provider configuration. The separate [sandbox member setup](live-integration.md) describes a runnable server and private provider file.

| Variable                         | Classification                   | Behavior                                                                                                 |
| -------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `APP_MODE`                       | Public                           | `preview` through `npm start`; explicitly `sandbox` through `npm run start:sandbox`; production rejected |
| `APP_ORIGIN`                     | Public                           | Exact HTTPS origin; sandbox example `https://localhost:5443`                                             |
| `PORT`                           | Public                           | Loopback listener matching the exact origin port                                                         |
| `TLS_KEY_FILE` / `TLS_CERT_FILE` | Private key / public certificate | Explicit sandbox TLS files; no system trust-store changes                                                |
| `DATABASE_URL`                   | Server secret                    | Dedicated migrated PostgreSQL for sandbox; explicit migration/cleanup tools                              |
| `OIDC_CONFIG_FILE`               | Secret file path                 | One or two server-only provider entries; see sandbox setup                                               |
| `RECORD_ENCRYPTION_KEY`          | Server secret                    | 32 random bytes as 64 lowercase hexadecimal characters; keep outside the database                        |
| `CSRF_SECRET`                    | Server secret                    | Separate 32 random bytes as 64 lowercase hexadecimal characters                                          |
| `XKOVA_API_URL`                  | Public server config             | Defaults to accepting exactly `https://sandbox-api.xkova.com`                                            |
| `XKOVA_ALLOWED_API_ORIGINS`      | Public server config             | Optional; see below                                                                                      |
| `XKOVA_WEBHOOK_SECRET`           | Server secret                    | Optional dedicated sandbox payment-endpoint secret; enables raw signed ingress, never frontend config    |
| `XKOVA_WEBHOOK_OBSERVER_API_KEY` | Server secret                    | Required with the webhook secret: separate read-only `xkv_test_` key for reconciliation reads            |
| `XKOVA_WEBHOOK_TENANT_ID`        | Public identifier                | Required with the webhook secret: exact tenant UUID for webhook scope                                    |
| `XKOVA_WORKSPACE_ID`             | Public identifier                | Exact reviewed sandbox workspace UUID                                                                    |

`XKOVA_ALLOWED_API_ORIGINS` is only for another XKOVA installation your XKOVA contact gives you. It is a comma-separated list of exact `https://` origins (no path, trailing slash, wildcard or IP address) added to the built-in allowlist so `XKOVA_API_URL` may point at one of them. Startup rejects malformed entries. The browser trusts the server-validated runtime origin. Preview refuses this variable like every other `XKOVA_*` value.

API keys, provider client secrets, publishable selectors, namespaces and configuration versions live in the private provider JSON, never in frontend variables. Auth0 Management API tokens and AWS provisioning credentials are not application runtime inputs.

## TLS and Local Database

`npm run cert` generates a 30-day self-signed localhost certificate/key under ignored `.local/tls/`, with owner-only directories/files. Existing files are preserved. For sandbox set the explicit TLS paths to your own localhost files. Renew only your own expired files while your own process is stopped. No trust-store changes occur.

For a dedicated local development database:

```sh
docker compose up -d postgres
DATABASE_URL=postgresql://sps:local-development-only@127.0.0.1:55432/sps npm run db:migrate
DATABASE_URL=postgresql://sps:local-development-only@127.0.0.1:55432/sps npm run db:cleanup
```

This public development password is bound to loopback. Never point migrations or tests at unrelated databases. Automated database tests own a separate temporary container/password.

Migrations are versioned and transactionally serialized. Cleanup removes expired credential/helper records and processed events older than seven days. Migration 002 keeps encrypted non-authority financial current-work fences at NULL expiry, independently of auth/review TTL; cleanup retains them and all unresolved/quarantined event hints. The latest financial record remains until deliberate terminal-state replacement or an independently reviewed retention operation. Failed reconciliation is durably quarantined after five attempts. Backup/restore, failed-job monitoring and hosted operation remain deployment work.

RecordCipher supports an external key ring plus active key ID. The current sandbox composition selects one `current` key; retain it across restarts or existing encrypted sessions cannot be read. An operational rotation CLI/key manager is pending.

## Before Production Work

Production is rejected. Hosted production use needs supported request signing, distributed request limits, reviewed provider/action policy, genuine wallet signing, durable product intents/events, operational key rotation, trusted TLS/proxy configuration, backups and monitoring. The loopback sandbox entry does not certify those capabilities.
