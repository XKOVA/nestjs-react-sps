# Webhook Audit Material

The event inbox stores the original verified signature header in the same encrypted record as the original raw body. Each accepted delivery also gets its own encrypted receipt; see [webhook receipts](webhook-original-receipts.md). Events trigger API reads and grant no authority. Never return or log either field. Keep the encryption key and signing secret out of source control.

Older records without a header can still be processed but cannot support an audit of the original signature. Do not rebuild or re-sign them. Review retention and access controls before production use. The XKOVA delivery API returns parsed payloads and metadata, not original bytes or headers.
