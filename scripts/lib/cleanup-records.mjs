/** Runs the exact existing retention policy, with independent receipt/cache expiry. */
export async function cleanupExpiredRecords(database) {
  const expired = await database.query(
    'DELETE FROM helper_records WHERE expires_at < now()',
  );
  const events = await database.query(
    "DELETE FROM webhook_inbox WHERE processed_at < now() - interval '7 days'",
  );
  const receipts = await database.query(
    'DELETE FROM webhook_receipts WHERE expires_at < now()',
  );
  const observations = await database.query(
    'DELETE FROM webhook_observations WHERE expires_at < now()',
  );
  return {
    expiredHelperRecords: expired.rowCount,
    expiredProcessedEvents: events.rowCount,
    expiredWebhookReceipts: receipts.rowCount,
    expiredWebhookObservations: observations.rowCount,
  };
}
