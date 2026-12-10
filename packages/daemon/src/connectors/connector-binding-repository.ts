import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  ConnectorBindingWarningSchema,
  type ConnectorBindingWarning,
  type ConnectorChannelBinding,
  type ConnectorChannelScope,
  type ConnectorChannelStatus,
  type ConnectorProviderId
} from '@cowoo/shared'

export interface ConnectorChannelBindingRecord extends ConnectorChannelBinding {
  readonly pauseNotifiedAt: number | null
}

interface ConnectorChannelBindingRow {
  id: string
  provider: ConnectorProviderId
  scope: ConnectorChannelScope
  project_id: string
  thread_id: string | null
  external_chat_id: string
  chat_mode: 'thread' | 'chat'
  group_name: string
  creating_bot_id: string
  status: ConnectorChannelStatus
  pause_notified_at: number | null
  warning_json: string | null
  created_at: number
  updated_at: number
}

export interface ConnectorThreadLinkRecord {
  readonly provider: ConnectorProviderId
  readonly externalChatId: string
  readonly externalThreadKey: string
  readonly threadId: string
  readonly rootMessageId: string
  readonly lastAddressedAgentId: string | null
  readonly createdAt: number
  readonly updatedAt: number
}

interface ConnectorThreadLinkRow {
  provider: ConnectorProviderId
  external_chat_id: string
  external_thread_key: string
  thread_id: string
  root_message_id: string
  last_addressed_agent_id: string | null
  created_at: number
  updated_at: number
}

function rowToBinding(row: ConnectorChannelBindingRow): ConnectorChannelBindingRecord {
  let warning: ConnectorBindingWarning | null = null
  if (row.warning_json) {
    try {
      const parsed = ConnectorBindingWarningSchema.safeParse(JSON.parse(row.warning_json))
      warning = parsed.success ? parsed.data : null
    } catch {
      warning = null
    }
  }
  return {
    id: row.id,
    provider: row.provider,
    scope: row.scope,
    projectId: row.project_id,
    threadId: row.thread_id,
    externalChatId: row.external_chat_id,
    chatMode: row.chat_mode,
    groupName: row.group_name,
    creatingBotId: row.creating_bot_id,
    status: row.status,
    pauseNotifiedAt: row.pause_notified_at,
    warning,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export function toPublicBinding(record: ConnectorChannelBindingRecord): ConnectorChannelBinding {
  const { pauseNotifiedAt: _ignored, ...pub } = record
  return pub
}

function rowToThreadLink(row: ConnectorThreadLinkRow): ConnectorThreadLinkRecord {
  return {
    provider: row.provider,
    externalChatId: row.external_chat_id,
    externalThreadKey: row.external_thread_key,
    threadId: row.thread_id,
    rootMessageId: row.root_message_id,
    lastAddressedAgentId: row.last_addressed_agent_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export class ConnectorBindingRepository {
  constructor(private readonly db: DatabaseSync) {}

  createBinding(input: {
    readonly provider: ConnectorProviderId
    readonly scope: ConnectorChannelScope
    readonly projectId: string
    readonly threadId: string | null
    readonly externalChatId: string
    readonly chatMode: 'thread' | 'chat'
    readonly groupName: string
    readonly creatingBotId: string
    readonly warning: ConnectorBindingWarning | null
  }): ConnectorChannelBindingRecord {
    const id = randomUUID()
    const now = Date.now()
    this.db
      .prepare(
        `INSERT INTO connector_channel_bindings
          (id, provider, scope, project_id, thread_id, external_chat_id, chat_mode, group_name,
           creating_bot_id, status, pause_notified_at, warning_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?, ?)`
      )
      .run(
        id,
        input.provider,
        input.scope,
        input.projectId,
        input.threadId,
        input.externalChatId,
        input.chatMode,
        input.groupName,
        input.creatingBotId,
        input.warning ? JSON.stringify(input.warning) : null,
        now,
        now
      )
    return this.getBindingById(id)!
  }

  getBindingById(bindingId: string): ConnectorChannelBindingRecord | null {
    const row = this.db
      .prepare('SELECT * FROM connector_channel_bindings WHERE id = ?')
      .get(bindingId) as ConnectorChannelBindingRow | undefined
    return row ? rowToBinding(row) : null
  }

  getBindingByChatId(
    provider: ConnectorProviderId,
    externalChatId: string
  ): ConnectorChannelBindingRecord | null {
    const row = this.db
      .prepare(
        'SELECT * FROM connector_channel_bindings WHERE provider = ? AND external_chat_id = ?'
      )
      .get(provider, externalChatId) as ConnectorChannelBindingRow | undefined
    return row ? rowToBinding(row) : null
  }

  getProjectBinding(
    provider: ConnectorProviderId,
    projectId: string
  ): ConnectorChannelBindingRecord | null {
    const row = this.db
      .prepare(
        "SELECT * FROM connector_channel_bindings WHERE provider = ? AND scope = 'project' AND project_id = ?"
      )
      .get(provider, projectId) as ConnectorChannelBindingRow | undefined
    return row ? rowToBinding(row) : null
  }

  getThreadBinding(
    provider: ConnectorProviderId,
    threadId: string
  ): ConnectorChannelBindingRecord | null {
    const row = this.db
      .prepare(
        "SELECT * FROM connector_channel_bindings WHERE provider = ? AND scope = 'thread' AND thread_id = ?"
      )
      .get(provider, threadId) as ConnectorChannelBindingRow | undefined
    return row ? rowToBinding(row) : null
  }

  listBindings(provider?: ConnectorProviderId): ConnectorChannelBindingRecord[] {
    const rows = (provider
      ? this.db
          .prepare(
            'SELECT * FROM connector_channel_bindings WHERE provider = ? ORDER BY created_at ASC'
          )
          .all(provider)
      : this.db
          .prepare('SELECT * FROM connector_channel_bindings ORDER BY created_at ASC')
          .all()) as unknown as ConnectorChannelBindingRow[]
    return rows.map(rowToBinding)
  }

  listProjectRelatedBindings(projectId: string): ConnectorChannelBindingRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM connector_channel_bindings WHERE project_id = ?')
      .all(projectId) as unknown as ConnectorChannelBindingRow[]
    return rows.map(rowToBinding)
  }

  updateBindingStatus(
    bindingId: string,
    status: ConnectorChannelStatus
  ): ConnectorChannelBindingRecord | null {
    if (status === 'active') {
      this.db
        .prepare(
          'UPDATE connector_channel_bindings SET status = ?, pause_notified_at = NULL, updated_at = ? WHERE id = ?'
        )
        .run(status, Date.now(), bindingId)
    } else {
      this.db
        .prepare('UPDATE connector_channel_bindings SET status = ?, updated_at = ? WHERE id = ?')
        .run(status, Date.now(), bindingId)
    }
    return this.getBindingById(bindingId)
  }

  markBindingPauseNotified(bindingId: string, now: number = Date.now()): void {
    this.db
      .prepare(
        'UPDATE connector_channel_bindings SET pause_notified_at = ?, updated_at = ? WHERE id = ?'
      )
      .run(now, now, bindingId)
  }

  updateBindingGroupName(
    bindingId: string,
    groupName: string
  ): ConnectorChannelBindingRecord | null {
    this.db
      .prepare('UPDATE connector_channel_bindings SET group_name = ?, updated_at = ? WHERE id = ?')
      .run(groupName, Date.now(), bindingId)
    return this.getBindingById(bindingId)
  }

  deleteBinding(bindingId: string): boolean {
    return (
      Number(
        this.db.prepare('DELETE FROM connector_channel_bindings WHERE id = ?').run(bindingId)
          .changes
      ) > 0
    )
  }

  getThreadLinkByExternalKey(
    provider: ConnectorProviderId,
    externalChatId: string,
    externalThreadKey: string
  ): ConnectorThreadLinkRecord | null {
    const row = this.db
      .prepare(
        'SELECT * FROM connector_thread_links WHERE provider = ? AND external_chat_id = ? AND external_thread_key = ?'
      )
      .get(provider, externalChatId, externalThreadKey) as ConnectorThreadLinkRow | undefined
    return row ? rowToThreadLink(row) : null
  }

  getThreadLinkByThreadId(
    provider: ConnectorProviderId,
    threadId: string
  ): ConnectorThreadLinkRecord | null {
    const row = this.db
      .prepare('SELECT * FROM connector_thread_links WHERE provider = ? AND thread_id = ?')
      .get(provider, threadId) as ConnectorThreadLinkRow | undefined
    return row ? rowToThreadLink(row) : null
  }

  upsertThreadLink(input: {
    readonly provider: ConnectorProviderId
    readonly externalChatId: string
    readonly externalThreadKey: string
    readonly threadId: string
    readonly rootMessageId: string
    readonly lastAddressedAgentId: string | null
  }): ConnectorThreadLinkRecord {
    const now = Date.now()
    this.db
      .prepare(
        `INSERT INTO connector_thread_links
          (provider, external_chat_id, external_thread_key, thread_id, root_message_id, last_addressed_agent_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(provider, external_chat_id, external_thread_key) DO UPDATE SET
           last_addressed_agent_id = COALESCE(excluded.last_addressed_agent_id, connector_thread_links.last_addressed_agent_id),
           updated_at = excluded.updated_at`
      )
      .run(
        input.provider,
        input.externalChatId,
        input.externalThreadKey,
        input.threadId,
        input.rootMessageId,
        input.lastAddressedAgentId,
        now,
        now
      )
    return this.getThreadLinkByExternalKey(
      input.provider,
      input.externalChatId,
      input.externalThreadKey
    )!
  }

  updateThreadLinkLastAgent(
    provider: ConnectorProviderId,
    threadId: string,
    agentId: string
  ): void {
    this.db
      .prepare(
        'UPDATE connector_thread_links SET last_addressed_agent_id = ?, updated_at = ? WHERE provider = ? AND thread_id = ?'
      )
      .run(agentId, Date.now(), provider, threadId)
  }

  tryRecordInboundDedup(
    provider: ConnectorProviderId,
    externalMessageId: string,
    now: number = Date.now()
  ): boolean {
    const result = this.db
      .prepare(
        'INSERT OR IGNORE INTO connector_inbound_dedup (provider, external_message_id, received_at) VALUES (?, ?, ?)'
      )
      .run(provider, externalMessageId, now)
    return Number(result.changes) > 0
  }

  recordOutboundMessage(input: {
    readonly provider: ConnectorProviderId
    readonly externalMessageId: string
    readonly cowooMessageId: string | null
    readonly threadId: string
    readonly botId: string
    readonly createdAt?: number
  }): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO connector_outbound_messages
          (provider, external_message_id, cowoo_message_id, thread_id, bot_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.provider,
        input.externalMessageId,
        input.cowooMessageId,
        input.threadId,
        input.botId,
        input.createdAt ?? Date.now()
      )
  }

  hasOutboundMessage(provider: ConnectorProviderId, externalMessageId: string): boolean {
    return Boolean(
      this.db
        .prepare(
          'SELECT 1 FROM connector_outbound_messages WHERE provider = ? AND external_message_id = ?'
        )
        .get(provider, externalMessageId)
    )
  }

  pruneOldRecords(now: number = Date.now()): void {
    this.db
      .prepare('DELETE FROM connector_inbound_dedup WHERE received_at < ?')
      .run(now - 7 * 86_400_000)
    this.db
      .prepare('DELETE FROM connector_outbound_messages WHERE created_at < ?')
      .run(now - 30 * 86_400_000)
  }
}
