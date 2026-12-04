# Webhook Receipts

The optional event route accepts only limited, uncompressed UTF-8 JSON. It reads the signature and Content-Type values from the raw headers and rejects duplicates. The SDK verifies the HMAC before anything is parsed or saved. Browser Origin and session checks are unchanged for browser routes. Never expose received bytes, headers, encryption keys or endpoint secrets.

Run the webhook receipts migration with `npm run db:migrate` before you enable the route. Events are deduplicated in the inbox. Every accepted delivery attempt also gets its own encrypted receipt, bound to a new request ID. Both are saved before the route returns 202. Property order can differ between genuine replays, so compare event identity only after each body's HMAC is verified.

Use a dedicated sandbox endpoint and a separate read-only API key. Set `XKOVA_WEBHOOK_SECRET`, `XKOVA_WEBHOOK_OBSERVER_API_KEY` and `XKOVA_WEBHOOK_TENANT_ID` together on the server. None of them belongs in `VITE_*` variables or source control. Confirm the minimum read grants in your own environment.

Each receipt expires after seven days, separately from the inbox. Payment observations are stored in the `webhook_observations` table. `npm run db:cleanup` removes expired receipts and observations and keeps the inbox rules. No scheduled cleanup job is included; add and review one before production use. Failed events are kept and set aside after five attempts. Workers lock the payment during the SDK read and cache update. Events never grant authority or change balances.

An audit can check each original request at its recorded verification time, but the live route always enforces the normal current-time HMAC window. Missing originals cannot be rebuilt or re-signed. The Console can replay only failed deliveries, so testing delivery failures needs a real transport fault after the app commits, not a forged event.
