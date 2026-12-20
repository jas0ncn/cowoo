import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { MemoryDraft, MemoryRecord } from '@cowoo/shared'
import { MemoryError } from '../memory/memory-reader.js'
import { MemoryStore } from '../memory/memory-store.js'
import { scrubForgottenMemoryGrowthRevisions } from './agent-growth-forgetting.js'
import {
  MEMORY_INDEX_KEY,
  memoryEntryScope,
  memoryEntryTitle,
  normalizeTopicKey,
  type MemoryAgent
} from './agent-memory-keys.js'
import {
  editorFor,
  findRecord,
  isTombstoned,
  readEntryContentFromStore,
  readEntrySnapshot,
  listTopicKeysFromDatabase,
  type AgentMemoryEntrySnapshot,
  type AgentMemoryWritePolicy,
  type AgentMemoryWriteSource
} from './agent-memory-sqlite-records.js'

export type {
  AgentMemoryEntrySnapshot,
  AgentMemoryEntryState,
  AgentMemoryWritePolicy,
  AgentMemoryWriteSource
} from './agent-memory-sqlite-records.js'

type AgentMemoryPatch = { content?: string; pinned?: boolean }
type MemoryApply = MemoryStore['apply']

export interface AgentMemoryEntryWriteOptions {
  readonly pinned: boolean
  readonly source: AgentMemoryWriteSource
  readonly expectedRevision?: number | null
  readonly ownerEdit?: boolean
}

export class AgentMemorySqliteWriter {
  constructor(
    private readonly db: DatabaseSync,
    private readonly store: MemoryStore,
    private readonly write: MemoryApply
  ) {}

  readEntryContent(agent: MemoryAgent, key: string): string | null {
    return readEntryContentFromStore(this.store, agent, key)
  }

  readEntrySnapshot(agent: MemoryAgent, key: string): AgentMemoryEntrySnapshot {
    return readEntrySnapshot(this.db, this.store, agent, key)
  }

  listTopics(agent: MemoryAgent): string[] {
    return listTopicKeysFromDatabase(this.db, agent)
  }

  readMemoryIndexSnapshot(agent: MemoryAgent): string | null {
    return this.readEntryContent(agent, MEMORY_INDEX_KEY)
  }

  writeEntry(
    agent: MemoryAgent,
    key: string,
    content: string,
    options: AgentMemoryEntryWriteOptions
  ): void {
    const active = findRecord(this.store, agent, key, 'active')
    if (active) {
      this.assertExpectedRevision(active, options.expectedRevision)
      this.updateActiveEntry(agent, key, active, content, options)
      return
    }

    const archived = findRecord(this.store, agent, key, 'archived')
    if (archived) {
      this.assertExpectedRevision(archived, options.expectedRevision)
      this.restoreArchivedEntry(agent, key, archived, content, options)
      return
    }

    this.assertExpectedRevision(null, options.expectedRevision)
    this.createEntry(agent, key, content, options)
  }

  writeMemoryIndex(
    agent: MemoryAgent,
    content: string,
    options: AgentMemoryWritePolicy = {}
  ): void {
    this.writeEntry(agent, MEMORY_INDEX_KEY, content, {
      pinned: true,
      source: options.source ?? 'manual',
      expectedRevision: options.expectedRevision,
      ownerEdit: options.ownerEdit
    })
  }

  writeTopicMemory(
    agent: MemoryAgent,
    topic: string,
    content: string,
    options: AgentMemoryWritePolicy = {}
  ): void {
    this.writeEntry(agent, normalizeTopicKey(topic), content, {
      pinned: false,
      source: options.source ?? 'manual',
      expectedRevision: options.expectedRevision,
      ownerEdit: options.ownerEdit
    })
  }

  deleteMemoryIndex(agent: MemoryAgent, options: AgentMemoryWritePolicy = {}): boolean {
    return this.archiveEntry(agent, MEMORY_INDEX_KEY, options)
  }

  deleteTopicMemory(
    agent: MemoryAgent,
    topic: string,
    options: AgentMemoryWritePolicy = {}
  ): boolean {
    return this.archiveEntry(agent, normalizeTopicKey(topic), options)
  }

  archiveEntry(agent: MemoryAgent, key: string, options: AgentMemoryWritePolicy = {}): boolean {
    const active = findRecord(this.store, agent, key, 'active')
    if (options.expectedRevision === undefined) {
      if (!active) {
        return false
      }
    } else {
      this.assertExpectedRevision(active, options.expectedRevision)
      if (!active) {
        return false
      }
    }

    this.write(editorFor(agent), randomUUID(), {
      action: 'archive',
      id: active.id,
      revision: active.revision
    })

    return true
  }

  restoreEntry(agent: MemoryAgent, key: string, options: AgentMemoryWritePolicy = {}): boolean {
    const archived = findRecord(this.store, agent, key, 'archived')
    if (options.expectedRevision === undefined) {
      if (!archived) {
        return false
      }
    } else {
      this.assertExpectedRevision(archived, options.expectedRevision)
      if (!archived) {
        return false
      }
    }

    this.write(editorFor(agent), randomUUID(), {
      action: 'restore',
      id: archived.id,
      revision: archived.revision
    })

    return true
  }

  forgetEntry(
    agent: MemoryAgent,
    key: string,
    assetKind: 'memory_index' | 'memory_topic',
    assetKey: string,
    options: AgentMemoryWritePolicy = {}
  ): boolean {
    const target =
      findRecord(this.store, agent, key, 'active') ?? findRecord(this.store, agent, key, 'archived')
    if (options.expectedRevision !== undefined) {
      this.assertExpectedRevision(target, options.expectedRevision)
    }
    if (!target) {
      return false
    }

    const agentId = agent.id
    this.write(
      editorFor(agent),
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

  private assertExpectedRevision(
    record: MemoryRecord | null,
    expectedRevision: number | null | undefined
  ): void {
    if (expectedRevision === undefined) {
      return
    }
    if (expectedRevision === null) {
      if (record) {
        throw new MemoryError('conflict')
      }
      return
    }
    if (!record || record.revision !== expectedRevision) {
      throw new MemoryError('conflict')
    }
  }

  private assertPayloadAllowed(
    agent: MemoryAgent,
    key: string,
    content: string,
    ownerEdit: boolean
  ): void {
    if (ownerEdit) {
      return
    }
    if (isTombstoned(this.db, agent, key, content)) {
      throw new MemoryError('forbidden')
    }
  }

  private updateActiveEntry(
    agent: MemoryAgent,
    key: string,
    active: MemoryRecord,
    content: string,
    options: AgentMemoryEntryWriteOptions
  ): void {
    if (active.content === content && active.pinned === options.pinned) {
      return
    }
    this.assertPayloadAllowed(agent, key, content, options.ownerEdit === true)

    const patch: AgentMemoryPatch = {}
    if (active.content !== content) {
      patch.content = content
    }
    if (active.pinned !== options.pinned) {
      patch.pinned = options.pinned
    }

    this.write(editorFor(agent), randomUUID(), {
      action: 'update',
      id: active.id,
      revision: active.revision,
      patch
    })
  }

  private restoreArchivedEntry(
    agent: MemoryAgent,
    key: string,
    archived: MemoryRecord,
    content: string,
    options: AgentMemoryEntryWriteOptions
  ): void {
    this.assertPayloadAllowed(agent, key, content, options.ownerEdit === true)

    let revision = archived.revision
    const patch: AgentMemoryPatch = {}
    if (archived.content !== content) {
      patch.content = content
    }
    if (archived.pinned !== options.pinned) {
      patch.pinned = options.pinned
    }

    if (Object.keys(patch).length > 0) {
      const updated = this.write(editorFor(agent), randomUUID(), {
        action: 'update',
        id: archived.id,
        revision,
        patch
      })
      revision = updated.revision
    }

    this.write(editorFor(agent), randomUUID(), {
      action: 'restore',
      id: archived.id,
      revision
    })
  }

  private createEntry(
    agent: MemoryAgent,
    key: string,
    content: string,
    options: AgentMemoryEntryWriteOptions
  ): void {
    this.assertPayloadAllowed(agent, key, content, options.ownerEdit === true)

    const draft: MemoryDraft = {
      title: memoryEntryTitle(key),
      content,
      kind: 'knowledge',
      form: 'note',
      key,
      pinned: options.pinned
    }
    const projectId = memoryEntryScope(agent)
    if (projectId !== undefined) {
      draft.projectId = projectId
    }

    this.write(editorFor(agent), randomUUID(), {
      action: 'create',
      source: options.ownerEdit ? 'manual' : options.source,
      draft
    })
  }
}
