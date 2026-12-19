import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { MemoryDraft, MemoryRecord, MemorySubject } from '@cowoo/shared'
import { MemoryStore, type MemoryWriter } from '../memory/memory-store.js'
import { digest, subjectHash } from '../memory/memory-suppression.js'
import { scrubForgottenMemoryGrowthRevisions } from './agent-growth-forgetting.js'
import { memoryEntryScope, memoryEntryTitle, type MemoryAgent } from './agent-memory-keys.js'

import type { AgentMemoryEntryState, AgentMemoryWriteSource } from './agent-memory-store.js'

type AgentMemoryPatch = { content?: string; pinned?: boolean }

function normalizedTombstoneKey(key: string): string {
  return key.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ')
}

export class AgentMemorySqliteRepository {
  private readonly db: DatabaseSync
  private readonly store: MemoryStore

  constructor(db: DatabaseSync, memoryStore?: MemoryStore, now?: () => number) {
    this.db = db
    this.store = memoryStore ?? new MemoryStore(db, now)
  }

  readEntryContent(agent: MemoryAgent, key: string): string | null {
    const record = this.findRecord(agent, key, 'active')

    return record?.content ?? null
  }

  writeEntry(
    agent: MemoryAgent,
    key: string,
    content: string,
    options: { readonly pinned: boolean; readonly source: AgentMemoryWriteSource }
  ): void {
    const active = this.findRecord(agent, key, 'active')
    if (active) {
      this.updateActiveEntry(agent, active, content, options.pinned)
      return
    }

    const archived = this.findRecord(agent, key, 'archived')
    if (archived) {
      this.restoreArchivedEntry(agent, archived, content, options.pinned)
      return
    }

    this.createEntry(agent, key, content, options)
  }

  archiveEntry(agent: MemoryAgent, key: string): boolean {
    const active = this.findRecord(agent, key, 'active')
    if (!active) {
      return false
    }

    this.store.apply(this.editor(agent), randomUUID(), {
      action: 'archive',
      id: active.id,
      revision: active.revision
    })

    return true
  }

  restoreEntry(agent: MemoryAgent, key: string): boolean {
    const archived = this.findRecord(agent, key, 'archived')
    if (!archived) {
      return false
    }

    this.store.apply(this.editor(agent), randomUUID(), {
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
    assetKey: string
  ): boolean {
    const target = this.findRecord(agent, key, 'active') ?? this.findRecord(agent, key, 'archived')
    if (!target) {
      return false
    }

    const agentId = agent.id
    this.store.apply(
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

  listEntries(agent: MemoryAgent, status: 'active' | 'archived'): MemoryRecord[] {
    const editor = this.editor(agent)
    const projectId = memoryEntryScope(agent) ?? null
    const items: MemoryRecord[] = []
    let offset = 0

    for (;;) {
      const page = this.store.list(editor, { projectId, status, limit: 50, offset })
      for (const item of page.items) {
        if (!('shared' in item)) {
          items.push(item)
        }
      }

      if (page.nextOffset === null) {
        break
      }
      offset = page.nextOffset
    }

    return items
  }

  entryState(agent: MemoryAgent, key: string): AgentMemoryEntryState {
    if (this.findRecord(agent, key, 'active')) {
      return 'active'
    }

    if (this.findRecord(agent, key, 'archived')) {
      return 'archived'
    }

    return this.isKeyTombstoned(agent, key) ? 'forgotten' : 'absent'
  }

  isKeyForgotten(agent: MemoryAgent, key: string): boolean {
    return this.isKeyTombstoned(agent, key)
  }

  private editor(agent: MemoryAgent): Extract<MemoryWriter, { role: 'desktop' }> {
    const subject: MemorySubject = { ownerType: 'agent', ownerId: agent.id }
    return { role: 'desktop', subject }
  }

  private findRecord(
    agent: MemoryAgent,
    key: string,
    status: 'active' | 'archived'
  ): MemoryRecord | null {
    const page = this.store.list(this.editor(agent), {
      key,
      projectId: memoryEntryScope(agent) ?? null,
      status,
      limit: 1
    })
    const item = page.items[0]

    return item && 'shared' in item ? null : ((item as MemoryRecord | undefined) ?? null)
  }

  private updateActiveEntry(
    agent: MemoryAgent,
    active: MemoryRecord,
    content: string,
    pinned: boolean
  ): void {
    if (active.content === content && active.pinned === pinned) {
      return
    }

    const patch: AgentMemoryPatch = {}
    if (active.content !== content) {
      patch.content = content
    }
    if (active.pinned !== pinned) {
      patch.pinned = pinned
    }

    this.store.apply(this.editor(agent), randomUUID(), {
      action: 'update',
      id: active.id,
      revision: active.revision,
      patch
    })
  }

  private restoreArchivedEntry(
    agent: MemoryAgent,
    archived: MemoryRecord,
    content: string,
    pinned: boolean
  ): void {
    let revision = archived.revision
    const patch: AgentMemoryPatch = {}
    if (archived.content !== content) {
      patch.content = content
    }
    if (archived.pinned !== pinned) {
      patch.pinned = pinned
    }

    if (Object.keys(patch).length > 0) {
      const updated = this.store.apply(this.editor(agent), randomUUID(), {
        action: 'update',
        id: archived.id,
        revision,
        patch
      })
      revision = updated.revision
    }

    this.store.apply(this.editor(agent), randomUUID(), {
      action: 'restore',
      id: archived.id,
      revision
    })
  }

  private createEntry(
    agent: MemoryAgent,
    key: string,
    content: string,
    options: { readonly pinned: boolean; readonly source: AgentMemoryWriteSource }
  ): void {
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

    this.store.apply(this.editor(agent), randomUUID(), {
      action: 'create',
      source: options.source,
      draft
    })
  }

  private isKeyTombstoned(agent: MemoryAgent, key: string): boolean {
    const scope = memoryEntryScope(agent) ?? null
    const subject = subjectHash({ ownerType: 'agent', ownerId: agent.id })
    const value = digest(scope, 'key', normalizedTombstoneKey(key))

    return Boolean(
      this.db
        .prepare('SELECT 1 FROM memory_tombstones WHERE subject_hash=? AND value_hash=?')
        .get(subject, value)
    )
  }
}
