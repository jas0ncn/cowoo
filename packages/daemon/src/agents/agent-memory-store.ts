import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { MemoryDraft, MemoryRecord, MemorySubject } from '@cowoo/shared'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { MemoryStore, type MemoryWriter } from '../memory/memory-store.js'
import { digest, subjectHash } from '../memory/memory-suppression.js'
import {
  MEMORY_INDEX_ASSET_KEY,
  MEMORY_INDEX_KEY,
  TOPIC_SLUG_PATTERN,
  memoryEntryScope,
  memoryEntryTitle,
  normalizeTopicKey,
  type MemoryAgent
} from './agent-memory-keys.js'
import { scrubForgottenMemoryGrowthRevisions } from './agent-growth-forgetting.js'
import {
  deleteLegacyMemoryIndex,
  deleteLegacyTopicMemory,
  identityFile,
  initializeIdentityFile,
  listLegacyTopics,
  readLegacyMemoryIndexSnapshot,
  readLegacyTopicMemory,
  readSafeAgentMemoryFile,
  resolveSafeAgentMemoryDir,
  writeLegacyMemoryIndex,
  writeLegacyTopicMemory,
  writeSafeAgentMemoryFile
} from './agent-memory-files.js'
import {
  exportAgentMemoryMarkdown,
  importAgentMemoryMarkdown,
  type AgentMemoryMarkdownBundle,
  type AgentMemoryMarkdownExportOptions,
  type AgentMemoryMarkdownImportOptions,
  type AgentMemoryMarkdownImportResult
} from './agent-memory-markdown.js'

export { MEMORY_INDEX_KEY, TOPIC_SLUG_PATTERN, type MemoryAgent } from './agent-memory-keys.js'
export { parseAgentMemoryMarkdownBundle } from './agent-memory-markdown.js'
export type {
  AgentMemoryMarkdownBundle,
  AgentMemoryMarkdownFile,
  AgentMemoryMarkdownImportResult
} from './agent-memory-markdown.js'
export type AgentMemoryWriteSource = 'manual' | 'distilled'
export type AgentMemoryEntryState = 'active' | 'archived' | 'forgotten' | 'absent'

type AgentMemoryPatch = { content?: string; pinned?: boolean }

export interface AgentMemoryWriteOptions {
  readonly source?: AgentMemoryWriteSource
}

export interface AgentMemoryStoreOptions {
  readonly db: DatabaseSync
  readonly memoryStore?: MemoryStore
  readonly now?: () => number
}

function normalizedTombstoneKey(key: string): string {
  return key.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ')
}

export class AgentMemoryStore {
  private readonly db?: DatabaseSync
  private readonly memoryStore?: MemoryStore

  constructor(
    private readonly paths: CowooPaths,
    options?: AgentMemoryStoreOptions
  ) {
    if (options) {
      this.db = options.db
      this.memoryStore = options.memoryStore ?? new MemoryStore(options.db, options.now)
    }
  }

  initializeIdentity(agent: MemoryAgent, content: string): void {
    initializeIdentityFile(this.paths, agent, content)
  }

  async readIdentity(agent: MemoryAgent): Promise<string> {
    return (await this.readIdentitySnapshot(agent)) ?? ''
  }

  async readIdentitySnapshot(agent: MemoryAgent): Promise<string | null> {
    const file = await identityFile(await resolveSafeAgentMemoryDir(this.paths, agent))
    return readSafeAgentMemoryFile(file)
  }

  async writeIdentity(agent: MemoryAgent, content: string): Promise<void> {
    await writeSafeAgentMemoryFile(
      await identityFile(await resolveSafeAgentMemoryDir(this.paths, agent)),
      content
    )
  }

  async readMemoryIndex(agent: MemoryAgent): Promise<string> {
    return (await this.readMemoryIndexSnapshot(agent)) ?? ''
  }

  async readMemoryIndexSnapshot(agent: MemoryAgent): Promise<string | null> {
    if (this.db) return this.readSqliteEntryContent(agent, MEMORY_INDEX_KEY)
    return readLegacyMemoryIndexSnapshot(this.paths, agent)
  }

  async writeMemoryIndex(
    agent: MemoryAgent,
    content: string,
    options?: AgentMemoryWriteOptions
  ): Promise<void> {
    if (this.db) {
      this.writeSqliteEntry(agent, MEMORY_INDEX_KEY, content, {
        pinned: true,
        source: options?.source ?? 'manual'
      })
      return
    }
    await writeLegacyMemoryIndex(this.paths, agent, content)
  }

  async deleteMemoryIndex(agent: MemoryAgent): Promise<boolean> {
    if (this.db) return this.archiveSqliteEntry(agent, MEMORY_INDEX_KEY)
    return deleteLegacyMemoryIndex(this.paths, agent)
  }

  async restoreMemoryIndex(agent: MemoryAgent): Promise<boolean> {
    if (!this.db) return false
    return this.restoreSqliteEntry(agent, MEMORY_INDEX_KEY)
  }

  async forgetMemoryIndex(agent: MemoryAgent): Promise<boolean> {
    return this.forgetEntry(agent, MEMORY_INDEX_KEY, 'memory_index', MEMORY_INDEX_ASSET_KEY)
  }

  async writeTopicMemory(
    agent: MemoryAgent,
    topic: string,
    content: string,
    options?: AgentMemoryWriteOptions
  ): Promise<void> {
    const key = normalizeTopicKey(topic)
    if (this.db) {
      this.writeSqliteEntry(agent, key, content, {
        pinned: false,
        source: options?.source ?? 'manual'
      })
      return
    }
    await writeLegacyTopicMemory(this.paths, agent, key, content)
  }

  async readTopicMemory(agent: MemoryAgent, topic: string): Promise<string | null> {
    const key = normalizeTopicKey(topic)
    if (this.db) return this.readSqliteEntryContent(agent, key)
    return readLegacyTopicMemory(this.paths, agent, key)
  }

  async listTopics(agent: MemoryAgent): Promise<string[]> {
    if (this.db) {
      return this.listSqliteEntries(agent, 'active')
        .map((item) => item.key)
        .filter((key): key is string => Boolean(key) && key !== MEMORY_INDEX_KEY)
        .filter((key) => TOPIC_SLUG_PATTERN.test(key))
        .toSorted()
    }
    return listLegacyTopics(this.paths, agent)
  }

  async deleteTopicMemory(agent: MemoryAgent, topic: string): Promise<boolean> {
    const key = normalizeTopicKey(topic)
    if (this.db) return this.archiveSqliteEntry(agent, key)
    return deleteLegacyTopicMemory(this.paths, agent, key)
  }

  async restoreTopicMemory(agent: MemoryAgent, topic: string): Promise<boolean> {
    if (!this.db) return false
    return this.restoreSqliteEntry(agent, normalizeTopicKey(topic))
  }

  async forgetTopicMemory(agent: MemoryAgent, topic: string): Promise<boolean> {
    const key = normalizeTopicKey(topic)
    return this.forgetEntry(agent, key, 'memory_topic', key)
  }

  async memoryEntryState(agent: MemoryAgent, key: string): Promise<AgentMemoryEntryState> {
    if (!this.db) {
      const content =
        key === MEMORY_INDEX_KEY
          ? await this.readMemoryIndexSnapshot(agent)
          : await this.readTopicMemory(agent, key)
      return content === null ? 'absent' : 'active'
    }
    if (this.findSqliteRecord(agent, key, 'active')) return 'active'
    if (this.findSqliteRecord(agent, key, 'archived')) return 'archived'
    return this.isKeyTombstoned(agent, key) ? 'forgotten' : 'absent'
  }

  isMemoryKeyForgotten(agent: MemoryAgent, key: string): boolean {
    if (!this.db) return false
    return this.isKeyTombstoned(agent, key)
  }

  async exportMarkdown(
    agent: MemoryAgent,
    options?: AgentMemoryMarkdownExportOptions
  ): Promise<AgentMemoryMarkdownBundle> {
    return exportAgentMemoryMarkdown(this, agent, options)
  }

  async importMarkdown(
    agent: MemoryAgent,
    input: unknown,
    options?: AgentMemoryMarkdownImportOptions
  ): Promise<AgentMemoryMarkdownImportResult> {
    return importAgentMemoryMarkdown(this, agent, input, options)
  }

  private sqliteStore(): MemoryStore {
    if (!this.memoryStore || !this.db) throw new Error('SQLite memory storage is not configured')
    return this.memoryStore
  }

  private sqliteDb(): DatabaseSync {
    if (!this.db) throw new Error('SQLite memory storage is not configured')
    return this.db
  }

  private editor(agent: MemoryAgent): Extract<MemoryWriter, { role: 'desktop' }> {
    const subject: MemorySubject = { ownerType: 'agent', ownerId: agent.id }
    return { role: 'desktop', subject }
  }

  private findSqliteRecord(
    agent: MemoryAgent,
    key: string,
    status: 'active' | 'archived'
  ): MemoryRecord | null {
    const page = this.sqliteStore().list(this.editor(agent), {
      key,
      projectId: memoryEntryScope(agent) ?? null,
      status,
      limit: 1
    })
    const item = page.items[0]
    return item && 'shared' in item ? null : ((item as MemoryRecord | undefined) ?? null)
  }

  private readSqliteEntryContent(agent: MemoryAgent, key: string): string | null {
    return this.findSqliteRecord(agent, key, 'active')?.content ?? null
  }

  private writeSqliteEntry(
    agent: MemoryAgent,
    key: string,
    content: string,
    options: { readonly pinned: boolean; readonly source: AgentMemoryWriteSource }
  ): void {
    const store = this.sqliteStore()
    const editor = this.editor(agent)
    const active = this.findSqliteRecord(agent, key, 'active')
    if (active) {
      if (active.content === content && active.pinned === options.pinned) return
      const patch: AgentMemoryPatch = {}
      if (active.content !== content) patch.content = content
      if (active.pinned !== options.pinned) patch.pinned = options.pinned
      store.apply(editor, randomUUID(), {
        action: 'update',
        id: active.id,
        revision: active.revision,
        patch
      })
      return
    }
    const archived = this.findSqliteRecord(agent, key, 'archived')
    if (archived) {
      let revision = archived.revision
      const patch: AgentMemoryPatch = {}
      if (archived.content !== content) patch.content = content
      if (archived.pinned !== options.pinned) patch.pinned = options.pinned
      if (Object.keys(patch).length > 0) {
        const updated = store.apply(editor, randomUUID(), {
          action: 'update',
          id: archived.id,
          revision,
          patch
        })
        revision = updated.revision
      }
      store.apply(editor, randomUUID(), {
        action: 'restore',
        id: archived.id,
        revision
      })
      return
    }
    const draft: MemoryDraft = {
      title: memoryEntryTitle(key),
      content,
      kind: 'knowledge',
      form: 'note',
      key,
      pinned: options.pinned
    }
    const projectId = memoryEntryScope(agent)
    if (projectId !== undefined) draft.projectId = projectId
    store.apply(editor, randomUUID(), { action: 'create', source: options.source, draft })
  }

  private archiveSqliteEntry(agent: MemoryAgent, key: string): boolean {
    const active = this.findSqliteRecord(agent, key, 'active')
    if (!active) return false
    this.sqliteStore().apply(this.editor(agent), randomUUID(), {
      action: 'archive',
      id: active.id,
      revision: active.revision
    })
    return true
  }

  private restoreSqliteEntry(agent: MemoryAgent, key: string): boolean {
    const archived = this.findSqliteRecord(agent, key, 'archived')
    if (!archived) return false
    this.sqliteStore().apply(this.editor(agent), randomUUID(), {
      action: 'restore',
      id: archived.id,
      revision: archived.revision
    })
    return true
  }

  private forgetEntry(
    agent: MemoryAgent,
    key: string,
    assetKind: 'memory_index' | 'memory_topic',
    assetKey: string
  ): boolean {
    if (!this.db) throw new Error('Privacy forget requires SQLite memory storage')
    const target =
      this.findSqliteRecord(agent, key, 'active') ?? this.findSqliteRecord(agent, key, 'archived')
    if (!target) return false
    const agentId = agent.id
    this.sqliteStore().apply(
      this.editor(agent),
      randomUUID(),
      { action: 'forget', id: target.id, revision: target.revision },
      {
        atomic: (db) => {
          scrubForgottenMemoryGrowthRevisions(db, agentId, assetKind, assetKey)
          return undefined
        }
      }
    )
    return true
  }

  private listSqliteEntries(agent: MemoryAgent, status: 'active' | 'archived'): MemoryRecord[] {
    const store = this.sqliteStore()
    const editor = this.editor(agent)
    const projectId = memoryEntryScope(agent) ?? null
    const items: MemoryRecord[] = []
    let offset = 0
    for (;;) {
      const page = store.list(editor, { projectId, status, limit: 50, offset })
      for (const item of page.items) {
        if (!('shared' in item)) items.push(item)
      }
      if (page.nextOffset === null) break
      offset = page.nextOffset
    }
    return items
  }

  private isKeyTombstoned(agent: MemoryAgent, key: string): boolean {
    const db = this.sqliteDb()
    const scope = memoryEntryScope(agent) ?? null
    const subject = subjectHash({ ownerType: 'agent', ownerId: agent.id })
    const value = digest(scope, 'key', normalizedTombstoneKey(key))
    return Boolean(
      db
        .prepare('SELECT 1 FROM memory_tombstones WHERE subject_hash=? AND value_hash=?')
        .get(subject, value)
    )
  }
}
