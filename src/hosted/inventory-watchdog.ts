/** Independent of the gateway's scheduler. Queue contains only an outbox ID.
 * The gateway's existing queue consumer owns private destination validation. */
export async function watchCollector(
  env: { CONTROL_DB: D1Database; OPS_TELEGRAM_QUEUE?: Queue<{ id: string }> },
  now = Date.now(),
) {
  const queue = env.OPS_TELEGRAM_QUEUE;
  if (!queue) return;
  const db = env.CONTROL_DB;
  const status = await db
    .prepare(
      `SELECT completed_at,
 (SELECT detail FROM ops_telegram_events WHERE id GLOB 'watchdog:*' AND kind='watchdog' ORDER BY at DESC LIMIT 1) previous
 FROM sync_monitor_control WHERE id=1 AND EXISTS(SELECT 1 FROM ops_telegram_settings WHERE id=1)`,
    )
    .first<{ completed_at: number | null; previous: string | null }>();
  if (!status) return;
  const stalled =
    !status.completed_at || now - status.completed_at > 12 * 60000;
  const alarm = 'Inventory monitor has not completed for 12 minutes';
  if (stalled !== (status.previous === alarm)) {
    const detail = stalled ? alarm : 'Inventory monitor resumed';
    const id = stalled
      ? 'watchdog:stopped:' + String(status.completed_at)
      : 'watchdog:resumed:' + status.completed_at;
    await db
      .prepare(
        "INSERT OR IGNORE INTO ops_telegram_events(id,kind,detail,at) VALUES(?,'watchdog',?,?)",
      )
      .bind(id, detail, now)
      .run();
  }
  const pending = await db
    .prepare(
      "SELECT id FROM ops_telegram_events WHERE delivered IS NULL AND due<=? AND kind='watchdog' ORDER BY at LIMIT 4",
    )
    .bind(now)
    .all<{ id: string }>();
  for (const row of pending.results) await queue.send({ id: row.id });
}
