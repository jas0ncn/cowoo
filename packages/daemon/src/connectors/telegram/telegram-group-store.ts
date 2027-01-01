import type { TelegramChat, TelegramMembership } from '@cowoo/connector'
import type { TelegramGroupBinding, TelegramIssue, TelegramThreadLink } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { TelegramBindingPromptStore } from './telegram-binding-prompt-store.js'
import { TelegramBindingRequestStore } from './telegram-binding-request-store.js'
import { TelegramGroupAccessStore } from './telegram-group-access-store.js'
import { telegramTopicUrl } from './telegram-position.js'

export type TelegramGroupChat = TelegramChat & { type: 'group' | 'supergroup' }
export type TelegramMembershipStatus = TelegramGroupBinding['bots'][number]['membership']

export function groupChat(chat: TelegramChat): chat is TelegramGroupChat {
  return chat.type === 'group' || chat.type === 'supergroup'
}

export function membershipStatus(member: TelegramMembership): TelegramMembershipStatus {
  if (member.status === 'left' || member.status === 'kicked') return 'not_member'
  if (member.status !== 'restricted') return 'member'
  if (!member.is_member) return 'not_member'
  return member.can_send_messages ? 'member' : 'cannot_send'
}

export interface TelegramGroup {
  id: string
  chat: TelegramGroupChat
  positionKey: string
  projectId: string
  revision: number
  ownerRevision: number
  boundAt: number
  fallbackAgentId: string | null
  issue: TelegramIssue | null
}

interface GroupRow {
  id: string
  position_key: string
  chat_id: string
  project_id: string
  revision: number
  owner_revision: number
  bound_at: number
  fallback_agent_id: string | null
  chat_json: string
  issue_json: string | null
}

export interface TelegramTopic {
  threadId: string | null
  title: string | null
  closed: boolean
}

function readGroup(row: GroupRow): TelegramGroup {
  return {
    id: row.id,
    chat: JSON.parse(row.chat_json) as TelegramGroupChat,
    positionKey: row.position_key,
    projectId: row.project_id,
    revision: row.revision,
    ownerRevision: row.owner_revision,
    boundAt: row.bound_at,
    fallbackAgentId: row.fallback_agent_id,
    issue: row.issue_json ? (JSON.parse(row.issue_json) as TelegramIssue) : null
  }
}

export class TelegramGroupStore {
  readonly access: TelegramGroupAccessStore
  readonly bindingPrompts: TelegramBindingPromptStore
  readonly bindingRequests: TelegramBindingRequestStore

  constructor(readonly db: DatabaseSync) {
    this.access = new TelegramGroupAccessStore(db)
    this.bindingPrompts = new TelegramBindingPromptStore(db)
    this.bindingRequests = new TelegramBindingRequestStore(db)
  }

  list(): TelegramGroup[] {
    return (
      this.db
        .prepare(`SELECT binding.*, position.position_key
      FROM telegram_bindings binding
      JOIN telegram_binding_positions position ON position.binding_id = binding.id
      ORDER BY binding.rowid`)
        .all() as unknown as GroupRow[]
    ).map(readGroup)
  }

  get(id: string): TelegramGroup | null {
    const row = this.db
      .prepare(`SELECT binding.*, position.position_key
      FROM telegram_bindings binding
      JOIN telegram_binding_positions position ON position.binding_id = binding.id
      WHERE binding.id = ?`)
      .get(id) as GroupRow | undefined
    return row ? readGroup(row) : null
  }

  listChat(chatId: string): TelegramGroup[] {
    return (
      this.db
        .prepare(`SELECT binding.*, position.position_key
      FROM telegram_bindings binding
      JOIN telegram_binding_positions position ON position.binding_id = binding.id
      WHERE position.chat_id = ? ORDER BY binding.rowid`)
        .all(chatId) as unknown as GroupRow[]
    ).map(readGroup)
  }

  forPosition(chatId: string, key: string): TelegramGroup | null {
    // A disconnected position shadows the legacy default until it is explicitly linked again.
    const position = this.db
      .prepare(`SELECT binding_id FROM telegram_binding_positions
      WHERE chat_id = ? AND position_key IN (?, '') ORDER BY position_key DESC LIMIT 1`)
      .get(chatId, key) as { binding_id: string | null } | undefined
    return position?.binding_id ? this.get(position.binding_id) : null
  }

  restoreLegacyChat(chatId: string): void {
    this.db
      .prepare(`DELETE FROM telegram_binding_positions
      WHERE chat_id = ? AND position_key = 'chat' AND binding_id IS NULL`)
      .run(chatId)
  }

  insert(group: TelegramGroup): void {
    this.db
      .prepare(`INSERT INTO telegram_bindings
      (id, chat_id, project_id, revision, owner_revision, bound_at, fallback_agent_id, chat_json, issue_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        group.id,
        group.chat.id,
        group.projectId,
        group.revision,
        group.ownerRevision,
        group.boundAt,
        group.fallbackAgentId,
        JSON.stringify(group.chat),
        group.issue && JSON.stringify(group.issue)
      )
    const position = this.db
      .prepare(`INSERT INTO telegram_binding_positions
      (chat_id, position_key, binding_id) VALUES (?, ?, ?)
      ON CONFLICT (chat_id, position_key) DO UPDATE SET binding_id = excluded.binding_id
      WHERE telegram_binding_positions.binding_id IS NULL`)
      .run(group.chat.id, group.positionKey, group.id)
    if (!position.changes) throw new Error('The Telegram position is already bound.')
    if (group.positionKey) this.bindingPrompts.clearPosition(group.chat.id, group.positionKey)
  }

  setProject(
    group: TelegramGroup,
    projectId: string,
    fallbackAgentId: string | null,
    now: number,
    ownerRevision: number
  ): void {
    const moved = group.projectId !== projectId
    this.db
      .prepare(`UPDATE telegram_bindings SET project_id = ?, fallback_agent_id = ?,
      revision = ?, bound_at = ?, owner_revision = ? WHERE id = ?`)
      .run(
        projectId,
        fallbackAgentId,
        group.revision + Number(moved),
        moved ? now : group.boundAt,
        ownerRevision,
        group.id
      )
  }

  setChat(chat: TelegramGroupChat): boolean {
    const encoded = JSON.stringify(chat)
    return Boolean(
      this.db
        .prepare('UPDATE telegram_bindings SET chat_json = ? WHERE chat_id = ? AND chat_json <> ?')
        .run(encoded, chat.id, encoded).changes
    )
  }

  flagGroup(group: TelegramGroup, issue: TelegramIssue): boolean {
    const encoded = JSON.stringify(issue)
    return Boolean(
      this.db
        .prepare('UPDATE telegram_bindings SET issue_json = ? WHERE id = ? AND issue_json IS NOT ?')
        .run(encoded, group.id, encoded).changes
    )
  }

  flagChat(chatId: string, issue: TelegramIssue): boolean {
    const encoded = JSON.stringify(issue)
    if (issue.code === 'group_unavailable') this.bindingPrompts.clearChat(chatId)
    return Boolean(
      this.db
        .prepare(
          'UPDATE telegram_bindings SET issue_json = ? WHERE chat_id = ? AND issue_json IS NOT ?'
        )
        .run(encoded, chatId, encoded).changes
    )
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM telegram_bindings WHERE id = ?').run(id)
  }

  bots(bindingId: string): TelegramGroupBinding['bots'] {
    const rows = this.db
      .prepare(`SELECT bot_id, enabled, membership FROM telegram_binding_bots
      WHERE binding_id = ? ORDER BY rowid`)
      .all(bindingId) as { bot_id: string; enabled: number; membership: TelegramMembershipStatus }[]
    return rows.map(({ bot_id, enabled, membership }) => ({
      botId: bot_id,
      enabled: Boolean(enabled),
      membership
    }))
  }

  configuredBot(
    bindingId: string,
    botId: string
  ): { enabled: boolean; membership: TelegramMembershipStatus; generation: number } | null {
    const row = this.db
      .prepare(
        'SELECT enabled, membership, generation FROM telegram_binding_bots WHERE binding_id = ? AND bot_id = ?'
      )
      .get(bindingId, botId) as
      | { enabled: number; membership: TelegramMembershipStatus; generation: number }
      | undefined
    return row ? { ...row, enabled: Boolean(row.enabled) } : null
  }

  setBot(
    bindingId: string,
    botId: string,
    enabled: boolean,
    membership: TelegramMembershipStatus
  ): boolean {
    return Boolean(
      this.db
        .prepare(`INSERT INTO telegram_binding_bots (binding_id, bot_id, enabled, membership)
      VALUES (?, ?, ?, ?) ON CONFLICT (binding_id, bot_id) DO UPDATE
      SET enabled = excluded.enabled, membership = excluded.membership, generation = generation + 1
      WHERE enabled <> excluded.enabled OR membership <> excluded.membership`)
        .run(bindingId, botId, Number(enabled), membership).changes
    )
  }

  setChatMembership(chatId: string, botId: string, membership: TelegramMembershipStatus): boolean {
    if (membership !== 'member') this.bindingPrompts.clearChat(chatId, botId)
    return Boolean(
      this.db
        .prepare(`UPDATE telegram_binding_bots
        SET membership = $membership, enabled = enabled AND $canSend, generation = generation + 1
        WHERE bot_id = $botId AND binding_id IN (SELECT id FROM telegram_bindings WHERE chat_id = $chatId)
          AND (membership <> $membership OR (enabled = 1 AND NOT $canSend))`)
        .run({ chatId, botId, membership, canSend: Number(membership === 'member') }).changes
    )
  }

  topic(group: TelegramGroup, key: string): TelegramTopic | null {
    const row = this.db
      .prepare(`SELECT thread_id, title, closed FROM telegram_topics
      WHERE binding_id = ? AND binding_revision = ? AND topic_key = ?`)
      .get(group.id, group.revision, key) as
      | {
          thread_id: string | null
          title: string | null
          closed: number
        }
      | undefined
    return row ? { threadId: row.thread_id, title: row.title, closed: Boolean(row.closed) } : null
  }

  threadLinks(): TelegramThreadLink[] {
    const rows = this.db
      .prepare(`SELECT topic.thread_id, topic.binding_id, topic.topic_key, binding.chat_json
      FROM telegram_topics topic
      JOIN telegram_bindings binding
        ON binding.id = topic.binding_id AND binding.revision = topic.binding_revision
      JOIN telegram_binding_positions position ON position.binding_id = binding.id
      JOIN threads thread ON thread.id = topic.thread_id AND thread.project_id = binding.project_id
      JOIN projects project ON project.id = binding.project_id
      WHERE thread.archived_at IS NULL AND thread.status <> 'archived' AND thread.hidden = 0
        AND project.archived_at IS NULL AND json_extract(binding.issue_json, '$.code') IS NOT 'group_unavailable'
        AND (topic.topic_key <> 'chat') = COALESCE(json_extract(binding.chat_json, '$.is_forum'), 0)
        AND position.position_key = COALESCE(
          (SELECT explicit.position_key FROM telegram_binding_positions explicit
           WHERE explicit.chat_id = binding.chat_id AND explicit.position_key = topic.topic_key),
          ''
        )
      ORDER BY topic.rowid`)
      .all() as { thread_id: string; binding_id: string; topic_key: string; chat_json: string }[]
    return rows.map(({ thread_id, binding_id, topic_key, chat_json }) => ({
      threadId: thread_id,
      bindingId: binding_id,
      url: telegramTopicUrl(JSON.parse(chat_json) as TelegramGroupChat, topic_key)
    }))
  }

  saveTopic(group: TelegramGroup, key: string, topic: TelegramTopic): void {
    this.db
      .prepare(`INSERT INTO telegram_topics (binding_id, binding_revision, topic_key, thread_id, title, closed)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (binding_id, binding_revision, topic_key) DO UPDATE
      SET thread_id = excluded.thread_id, title = excluded.title, closed = excluded.closed`)
      .run(group.id, group.revision, key, topic.threadId, topic.title, Number(topic.closed))
    if (topic.threadId || topic.closed) this.bindingPrompts.clearPosition(group.chat.id, key)
  }
}

export function isTelegramGroupThread(db: DatabaseSync, threadId: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM telegram_topics WHERE thread_id = ?').get(threadId))
}
