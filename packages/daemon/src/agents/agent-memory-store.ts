import type { DatabaseSync } from 'node:sqlite'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { MemoryStore } from '../memory/memory-store.js'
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
  MEMORY_INDEX_KEY,
  normalizeMemoryEntryKey,
  normalizeTopicKey,
  type MemoryAgent
} from './agent-memory-keys.js'
import {
  applyAgentMemoryMarkdownBundle,
  exportAgentMemoryMarkdown,
  importParsedAgentMemoryMarkdown,
  parseAgentMemoryMarkdownBundle,
  type AgentMemoryMarkdownBundle,
  type AgentMemoryMarkdownExportOptions,
  type AgentMemoryMarkdownImportOptions,
  type AgentMemoryMarkdownImportResult
} from './agent-memory-markdown.js'
import {
  AgentMemorySqliteRepository,
  type AgentMemoryEntrySnapshot,
  type AgentMemoryEntryState,
  type AgentMemoryExposureRecord,
  type AgentMemoryWritePolicy
} from './agent-memory-sqlite.js'

export { MEMORY_INDEX_KEY, TOPIC_SLUG_PATTERN, type MemoryAgent } from './agent-memory-keys.js'
export { parseAgentMemoryMarkdownBundle } from './agent-memory-markdown.js'
export type {
  AgentMemoryMarkdownBundle,
  AgentMemoryMarkdownFile,
  AgentMemoryMarkdownImportResult
} from './agent-memory-markdown.js'
export type {
  AgentMemoryEntrySnapshot,
  AgentMemoryEntryState,
  AgentMemoryExposureRecord,
  AgentMemoryWriteSource
} from './agent-memory-sqlite.js'

// ownerEdit is for a trusted, server-derived owner edit only. Never forward bundle/model input.
export type AgentMemoryWriteOptions = AgentMemoryWritePolicy

export interface AgentMemoryStoreOptions {
  readonly db: DatabaseSync
  readonly memoryStore?: MemoryStore
  readonly now?: () => number
}

export class AgentMemoryStore {
  private readonly sqlite?: AgentMemorySqliteRepository

  constructor(
    private readonly paths: CowooPaths,
    options?: AgentMemoryStoreOptions
  ) {
    if (options) {
      this.sqlite = new AgentMemorySqliteRepository(options.db, options.memoryStore, options.now)
    }
  }

  initializeIdentity(agent: MemoryAgent, content: string): void {
    initializeIdentityFile(this.paths, agent, content)
  }

  async readIdentity(agent: MemoryAgent): Promise<string> {
    return (await this.readIdentitySnapshot(agent)) ?? ''
  }

  async readIdentitySnapshot(agent: MemoryAgent): Promise<string | null> {
    const dir = await resolveSafeAgentMemoryDir(this.paths, agent)
    const file = await identityFile(dir)

    return readSafeAgentMemoryFile(file)
  }

  async writeIdentity(agent: MemoryAgent, content: string): Promise<void> {
    const dir = await resolveSafeAgentMemoryDir(this.paths, agent)
    const file = await identityFile(dir)

    await writeSafeAgentMemoryFile(file, content)
  }

  async readMemoryIndex(agent: MemoryAgent): Promise<string> {
    return (await this.readMemoryIndexSnapshot(agent)) ?? ''
  }

  async readMemoryIndexSnapshot(agent: MemoryAgent): Promise<string | null> {
    if (this.sqlite) {
      return this.sqlite.readEntryContent(agent, MEMORY_INDEX_KEY)
    }
    return readLegacyMemoryIndexSnapshot(this.paths, agent)
  }

  async writeMemoryIndex(
    agent: MemoryAgent,
    content: string,
    options?: AgentMemoryWriteOptions
  ): Promise<void> {
    if (this.sqlite) {
      this.sqlite.writeEntry(agent, MEMORY_INDEX_KEY, content, {
        pinned: true,
        source: options?.source ?? 'manual',
        expectedRevision: options?.expectedRevision,
        ownerEdit: options?.ownerEdit,
        allowRestore: options?.allowRestore
      })
      return
    }
    await writeLegacyMemoryIndex(this.paths, agent, content)
  }

  async deleteMemoryIndex(agent: MemoryAgent, options?: AgentMemoryWriteOptions): Promise<boolean> {
    if (this.sqlite) {
      return this.sqlite.archiveEntry(agent, MEMORY_INDEX_KEY, options)
    }
    return deleteLegacyMemoryIndex(this.paths, agent)
  }

  async restoreMemoryIndex(
    agent: MemoryAgent,
    options?: AgentMemoryWriteOptions
  ): Promise<boolean> {
    if (!this.sqlite) {
      return false
    }
    return this.sqlite.restoreEntry(agent, MEMORY_INDEX_KEY, options)
  }

  async forgetMemoryIndex(agent: MemoryAgent, options?: AgentMemoryWriteOptions): Promise<boolean> {
    return this.forgetEntry(agent, MEMORY_INDEX_KEY, options)
  }

  async writeTopicMemory(
    agent: MemoryAgent,
    topic: string,
    content: string,
    options?: AgentMemoryWriteOptions
  ): Promise<void> {
    const key = normalizeTopicKey(topic)
    if (this.sqlite) {
      this.sqlite.writeEntry(agent, key, content, {
        pinned: false,
        source: options?.source ?? 'manual',
        expectedRevision: options?.expectedRevision,
        ownerEdit: options?.ownerEdit,
        allowRestore: options?.allowRestore
      })
      return
    }
    await writeLegacyTopicMemory(this.paths, agent, key, content)
  }

  readMemoryIndexRecord(agent: MemoryAgent): AgentMemoryExposureRecord | null {
    return this.sqlite?.readActiveExposureRecord(agent, MEMORY_INDEX_KEY) ?? null
  }

  readTopicMemoryRecord(agent: MemoryAgent, topic: string): AgentMemoryExposureRecord | null {
    return this.sqlite?.readActiveExposureRecord(agent, normalizeTopicKey(topic)) ?? null
  }

  async readTopicMemory(agent: MemoryAgent, topic: string): Promise<string | null> {
    const key = normalizeTopicKey(topic)
    if (this.sqlite) {
      return this.sqlite.readEntryContent(agent, key)
    }
    return readLegacyTopicMemory(this.paths, agent, key)
  }

  async listTopics(agent: MemoryAgent): Promise<string[]> {
    if (this.sqlite) {
      return this.sqlite.listTopicKeys(agent)
    }
    return listLegacyTopics(this.paths, agent)
  }

  async deleteTopicMemory(
    agent: MemoryAgent,
    topic: string,
    options?: AgentMemoryWriteOptions
  ): Promise<boolean> {
    const key = normalizeTopicKey(topic)
    if (this.sqlite) {
      return this.sqlite.archiveEntry(agent, key, options)
    }
    return deleteLegacyTopicMemory(this.paths, agent, key)
  }

  async restoreTopicMemory(
    agent: MemoryAgent,
    topic: string,
    options?: AgentMemoryWriteOptions
  ): Promise<boolean> {
    if (!this.sqlite) {
      return false
    }
    return this.sqlite.restoreEntry(agent, normalizeTopicKey(topic), options)
  }

  async forgetTopicMemory(
    agent: MemoryAgent,
    topic: string,
    options?: AgentMemoryWriteOptions
  ): Promise<boolean> {
    const key = normalizeTopicKey(topic)
    return this.forgetEntry(agent, key, options)
  }

  async readEntrySnapshot(agent: MemoryAgent, key: string): Promise<AgentMemoryEntrySnapshot> {
    const normalized = normalizeMemoryEntryKey(key)
    if (this.sqlite) {
      return this.sqlite.readEntrySnapshot(agent, normalized)
    }

    const content =
      normalized === MEMORY_INDEX_KEY
        ? await this.readMemoryIndexSnapshot(agent)
        : await this.readTopicMemory(agent, normalized)
    return {
      content,
      revision: null,
      state: content === null ? 'absent' : 'active'
    }
  }

  async memoryEntryState(agent: MemoryAgent, key: string): Promise<AgentMemoryEntryState> {
    return (await this.readEntrySnapshot(agent, key)).state
  }

  isMemoryKeyForgotten(agent: MemoryAgent, key: string): boolean {
    const normalized = normalizeMemoryEntryKey(key)
    return this.sqlite?.isKeyForgotten(agent, normalized) ?? false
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
    const bundle = parseAgentMemoryMarkdownBundle(input)
    if (this.sqlite) {
      return this.sqlite.transaction((writer) =>
        applyAgentMemoryMarkdownBundle(writer, agent, bundle, options)
      )
    }
    return importParsedAgentMemoryMarkdown(this, agent, bundle, options)
  }

  private forgetEntry(agent: MemoryAgent, key: string, options?: AgentMemoryWriteOptions): boolean {
    if (!this.sqlite) {
      throw new Error('Privacy forget requires SQLite memory storage')
    }
    return this.sqlite.forgetEntry(agent, key, options)
  }
}
