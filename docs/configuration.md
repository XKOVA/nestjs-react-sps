# Configuration

The app reads only process environment variables. It does not load a `.env` file. The Vite build reads no `VITE_*` values, so nothing from the environment reaches the browser bundle. The preview refuses to start when provider or XKOVA variables are set.

## Contents

- [Environment Variables](#environment-variables)
- [Another XKOVA Installation](#another-xkova-installation)
- [TLS and Local Database](#tls-and-local-database)
- [Encryption Key](#encryption-key)
- [Before Production Use](#before-production-use)

## Environment Variables

| Variable                         | Type                             | Use                                                                                      |
| -------------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------- |
| `APP_MODE`                       | Public                           | `preview` for `npm start`; `sandbox` for `npm run start:sandbox`; production is rejected |
| `APP_ORIGIN`                     | Public                           | Exact HTTPS origin, for example `https://localhost:5443`                                 |
| `PORT`                           | Public                           | Loopback port; must match the `APP_ORIGIN` port                                          |
| `TLS_KEY_FILE` / `TLS_CERT_FILE` | Private key / public certificate | Sandbox TLS files                                                                        |
| `DATABASE_URL`                   | Secret                           | Dedicated, migrated PostgreSQL database for the sandbox                                  |
| `OIDC_CONFIG_FILE`               | Path to a secret file            | One to three provider records; see [sandbox setup](live-integration.md#provider-file)    |
| `RECORD_ENCRYPTION_KEY`          | Secret                           | 32 random bytes as 64 lowercase hex characters; keep outside the database                |
| `CSRF_SECRET`                    | Secret                           | A separate 32 random bytes as 64 lowercase hex characters                                |
| `XKOVA_API_URL`                  | Public                           | `https://sandbox-api.xkova.com` unless another origin is allowed                         |
| `XKOVA_ALLOWED_API_ORIGINS`      | Public                           | Optional; see below                                                                      |
| `XKOVA_WORKSPACE_ID`             | Public                           | Sandbox workspace UUID                                                                   |
| `XKOVA_WEBHOOK_SECRET`           | Secret                           | Optional; enables signed payment events                                                  |
| `XKOVA_WEBHOOK_OBSERVER_API_KEY` | Secret                           | Required with the webhook secret: a separate read-only `xkv_test_` key                   |
| `XKOVA_WEBHOOK_TENANT_ID`        | Public                           | Required with the webhook secret: tenant UUID                                            |

API keys, client secrets, publishable keys, provider namespaces and configuration versions live in the provider file, not in environment variables for the frontend. Auth0 Management API tokens and AWS credentials are not used by the app.

## Another XKOVA Installation

`XKOVA_ALLOWED_API_ORIGINS` is only for another XKOVA installation your XKOVA contact gives you. It is a comma-separated list of exact `https://` origins, with no path, trailing slash, wildcard or IP address. Startup rejects malformed entries and any `XKOVA_API_URL` outside the list. The browser uses the origin the server validated. The preview refuses this variable like every other `XKOVA_*` value.

## TLS and Local Database

`npm run cert` creates a 30-day self-signed localhost certificate and key in `.local/tls/` (ignored by Git, owner-only permissions). Existing files are kept. For the sandbox, point the TLS variables at your own localhost files. Nothing is added to the system trust store.

For a local development database:

```sh
docker compose up -d postgres
DATABASE_URL=postgresql://sps:local-development-only@127.0.0.1:55432/sps npm run db:migrate
DATABASE_URL=postgresql://sps:local-development-only@127.0.0.1:55432/sps npm run db:cleanup
```

This password is public and the database listens on loopback only. Do not point migrations or tests at other databases. Database tests start their own temporary container.

Migrations are versioned and run one at a time. `npm run db:cleanup` removes expired sessions and SDK records, and processed events older than seven days. It keeps unresolved payment and funding records (stored with no expiry), unresolved events and events set aside after five failed reads. Backups, failed-job monitoring and hosting are left to your deployment.

## Encryption Key

Stored records are encrypted with AES-256-GCM. The code supports a key ring with an active key ID; the sandbox uses one key named `current`. Keep it across restarts, or existing sessions and records cannot be read. Key rotation tooling is not included.

## Before Production Use

The code rejects production. Production use would need request signing, distributed rate limits, a reviewed provider and action policy, durable product events, key rotation, trusted TLS and proxy settings, backups and monitoring. The sandbox entry does not provide these.
