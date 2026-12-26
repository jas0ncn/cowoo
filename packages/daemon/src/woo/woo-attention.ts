import type { DatabaseSync } from 'node:sqlite'
import type { DaemonWsEvent, Message, WooSettings } from '@cowoo/shared'

// Only unsolicited updates share this budget. Explicit reminders have their own clock.
export function broadcastWooUpdate(
  db: DatabaseSync,
  message: Message,
  broadcast: (event: DaemonWsEvent) => void,
  initiative: WooSettings['initiative'] = 'balanced'
) {
  const now = message.createdAt
  const hour = new Date(now).getHours()
  const interval = initiative === 'active' ? 30 * 60000 : 3600000
  const alert =
    initiative !== 'quiet' &&
    hour >= 8 &&
    hour < 22 &&
    db
      .prepare(`INSERT INTO woo_attention(id, alerted_at) VALUES(1, ?)
      ON CONFLICT(id) DO UPDATE SET alerted_at=excluded.alerted_at
      WHERE alerted_at<=? OR alerted_at>?`)
      .run(now, now - interval, now).changes === 1
  broadcast({ kind: 'message_created', message })
  broadcast({ kind: 'message_updated', message, ...(!alert && { quiet: true as const }) })
}
