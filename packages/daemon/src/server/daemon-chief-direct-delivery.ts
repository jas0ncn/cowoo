import { CHIEF_THREAD_ID } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ConnectorManager } from '../connectors/connector-manager.js'

interface PendingReply {
  readonly request_message_id: string
  readonly response_message_id: string
}

export class DaemonChiefDirectDelivery {
  private readonly pending = new Set<Promise<void>>()
  private stopped = false

  constructor(
    private readonly db: DatabaseSync,
    private readonly getConnector: () => ConnectorManager | null
  ) {}

  deliver(responseMessageId?: string): void {
    if (this.stopped) return
    const connector = this.getConnector()
    if (!connector) return
    const replies = this.db
      .prepare(`
      SELECT turn.request_message_id, turn.response_message_id
      FROM chief_turns turn
      JOIN messages request ON request.id = turn.request_message_id
      JOIN messages response ON response.id = turn.response_message_id
      WHERE turn.state = 'finished' AND turn.source_message_id IS NULL
        AND json_extract(request.origin_json, '$.chiefDirectOwner') IS NOT NULL
        AND response.status = 'done' AND response.turn_anchor = 0 AND trim(response.content) <> ''
        AND NOT EXISTS (
          SELECT 1 FROM connector_outbound_messages outbound
          WHERE outbound.cowoo_message_id = response.id AND outbound.thread_id = ?
        )
        ${responseMessageId ? 'AND response.id = ?' : ''}
      ORDER BY response.created_at, response.rowid
    `)
      .all(
        CHIEF_THREAD_ID,
        ...(responseMessageId ? [responseMessageId] : [])
      ) as unknown as PendingReply[]
    if (!replies.length) return
    const job = this.send(connector, replies).finally(() => this.pending.delete(job))
    this.pending.add(job)
  }

  private async send(connector: ConnectorManager, replies: readonly PendingReply[]): Promise<void> {
    for (const reply of replies) {
      if (this.stopped) return
      await connector
        .replyToChiefDirectMessage(reply.request_message_id, reply.response_message_id)
        .catch(() => false)
    }
  }

  async stop(): Promise<void> {
    this.stopped = true
    await Promise.all(this.pending)
  }
}
