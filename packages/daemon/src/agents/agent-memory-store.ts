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
  MEMORY_INDEX_ASSET_KEY,
  MEMORY_INDEX_KEY,
  TOPIC_SLUG_PATTERN,
  normalizeTopicKey,
  type MemoryAgent
} from './agent-memory-keys.js'
import {
  exportAgentMemoryMarkdown,
  importAgentMemoryMarkdown,
  type AgentMemoryMarkdownBundle,
  type AgentMemoryMarkdownExportOptions,
  type AgentMemoryMarkdownImportOptions,
  type AgentMemoryMarkdownImportResult
} from './agent-memory-markdown.js'
import { AgentMemorySqliteRepository } from './agent-memory-sqlite.js'

export { MEMORY_INDEX_KEY, TOPIC_SLUG_PATTERN, type MemoryAgent } from './agent-memory-keys.js'
export { parseAgentMemoryMarkdownBundle } from './agent-memory-markdown.js'
export type {
  AgentMemoryMarkdownBundle,
  AgentMemoryMarkdownFile,
  AgentMemoryMarkdownImportResult
} from './agent-memory-markdown.js'
export type AgentMemoryWriteSource = 'manual' | 'distilled'
export type AgentMemoryEntryState = 'active' | 'archived' | 'forgotten' | 'absent'

export interface AgentMemoryWriteOptions {
  readonly source?: AgentMemoryWriteSource
}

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
        source: options?.source ?? 'manual'
      })
      return
    }
    await writeLegacyMemoryIndex(this.paths, agent, content)
  }

  async deleteMemoryIndex(agent: MemoryAgent): Promise<boolean> {
    if (this.sqlite) {
      return this.sqlite.archiveEntry(agent, MEMORY_INDEX_KEY)
    }
    return deleteLegacyMemoryIndex(this.paths, agent)
  }

  async restoreMemoryIndex(agent: MemoryAgent): Promise<boolean> {
    if (!this.sqlite) {
      return false
    }
    return this.sqlite.restoreEntry(agent, MEMORY_INDEX_KEY)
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
    if (this.sqlite) {
      this.sqlite.writeEntry(agent, key, content, {
        pinned: false,
        source: options?.source ?? 'manual'
      })
      return
    }
    await writeLegacyTopicMemory(this.paths, agent, key, content)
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
      return this.sqlite
        .listEntries(agent, 'active')
        .map((item) => item.key)
        .filter((key): key is string => Boolean(key) && key !== MEMORY_INDEX_KEY)
        .filter((key) => TOPIC_SLUG_PATTERN.test(key))
        .toSorted()
    }
    return listLegacyTopics(this.paths, agent)
  }

  async deleteTopicMemory(agent: MemoryAgent, topic: string): Promise<boolean> {
    const key = normalizeTopicKey(topic)
    if (this.sqlite) {
      return this.sqlite.archiveEntry(agent, key)
    }
    return deleteLegacyTopicMemory(this.paths, agent, key)
  }

  async restoreTopicMemory(agent: MemoryAgent, topic: string): Promise<boolean> {
    if (!this.sqlite) {
      return false
    }
    return this.sqlite.restoreEntry(agent, normalizeTopicKey(topic))
  }

  async forgetTopicMemory(agent: MemoryAgent, topic: string): Promise<boolean> {
    const key = normalizeTopicKey(topic)
    return this.forgetEntry(agent, key, 'memory_topic', key)
  }

  async memoryEntryState(agent: MemoryAgent, key: string): Promise<AgentMemoryEntryState> {
    if (this.sqlite) {
      return this.sqlite.entryState(agent, key)
    }

    const content =
      key === MEMORY_INDEX_KEY
        ? await this.readMemoryIndexSnapshot(agent)
        : await this.readTopicMemory(agent, key)

    return content === null ? 'absent' : 'active'
  }

  isMemoryKeyForgotten(agent: MemoryAgent, key: string): boolean {
    return this.sqlite?.isKeyForgotten(agent, key) ?? false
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

  private forgetEntry(
    agent: MemoryAgent,
    key: string,
    assetKind: 'memory_index' | 'memory_topic',
    assetKey: string
  ): boolean {
    if (!this.sqlite) {
      throw new Error('Privacy forget requires SQLite memory storage')
    }

    return this.sqlite.forgetEntry(agent, key, assetKind, assetKey)
  }
}
