import type { DatabaseSync } from 'node:sqlite'
import { MemoryStore } from '../memory/memory-store.js'
import type { MemoryAgent } from './agent-memory-keys.js'
import { AgentMemorySqliteWriter } from './agent-memory-sqlite-writer.js'
import {
  isMemoryKeyTombstoned,
  listTopicKeysFromDatabase,
  readActiveExposureRecord,
  readEntryContentFromStore,
  readEntrySnapshot,
  type AgentMemoryEntrySnapshot,
  type AgentMemoryExposureRecord,
  type AgentMemoryWritePolicy
} from './agent-memory-sqlite-records.js'
import type { AgentMemoryEntryWriteOptions } from './agent-memory-sqlite-writer.js'

export type {
  AgentMemoryEntrySnapshot,
  AgentMemoryEntryState,
  AgentMemoryExposureRecord,
  AgentMemoryWritePolicy,
  AgentMemoryWriteSource
} from './agent-memory-sqlite-records.js'

export class AgentMemorySqliteRepository {
  private readonly db: DatabaseSync
  private readonly store: MemoryStore

  constructor(db: DatabaseSync, memoryStore?: MemoryStore, now?: () => number) {
    this.db = db
    this.store = memoryStore ?? new MemoryStore(db, now)
  }

  transaction<T>(run: (writer: AgentMemorySqliteWriter) => T): T {
    return this.store.transaction((write) =>
      run(new AgentMemorySqliteWriter(this.db, this.store, write))
    )
  }

  readEntryContent(agent: MemoryAgent, key: string): string | null {
    return readEntryContentFromStore(this.store, agent, key)
  }

  readEntrySnapshot(agent: MemoryAgent, key: string): AgentMemoryEntrySnapshot {
    return readEntrySnapshot(this.db, this.store, agent, key)
  }

  readActiveExposureRecord(agent: MemoryAgent, key: string): AgentMemoryExposureRecord | null {
    return readActiveExposureRecord(this.store, agent, key)
  }

  listTopicKeys(agent: MemoryAgent): string[] {
    return listTopicKeysFromDatabase(this.db, agent)
  }

  writeEntry(
    agent: MemoryAgent,
    key: string,
    content: string,
    options: AgentMemoryEntryWriteOptions
  ): void {
    this.transaction((writer) => writer.writeEntry(agent, key, content, options))
  }

  archiveEntry(agent: MemoryAgent, key: string, options: AgentMemoryWritePolicy = {}): boolean {
    return this.transaction((writer) => writer.archiveEntry(agent, key, options))
  }

  restoreEntry(agent: MemoryAgent, key: string, options: AgentMemoryWritePolicy = {}): boolean {
    return this.transaction((writer) => writer.restoreEntry(agent, key, options))
  }

  forgetEntry(agent: MemoryAgent, key: string, options: AgentMemoryWritePolicy = {}): boolean {
    return this.transaction((writer) => writer.forgetEntry(agent, key, options))
  }

  isKeyForgotten(agent: MemoryAgent, key: string): boolean {
    return isMemoryKeyTombstoned(this.db, agent, key)
  }
}
