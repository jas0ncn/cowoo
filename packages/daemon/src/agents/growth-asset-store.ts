import { unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Agent, AgentAssetRevision } from '@cowoo/shared'
import { agentRootDir, type CowooPaths } from '../paths/cowoo-paths.js'
import {
  AgentMemoryStore,
  type AgentMemoryEntrySnapshot,
  type AgentMemoryWriteSource
} from './agent-memory-store.js'
import { MEMORY_INDEX_KEY, memoryTopicKeyFromAssetKey } from './agent-memory-keys.js'
import { AgentSkillStore } from './agent-skill-store.js'
import { ProjectDomainMapStore } from './project-domain-map-store.js'
import type { RecordAssetRevisionInput } from './growth-event-store.js'
import type { DbRow } from './growth-sql.js'

type GrowthAgent = Pick<Agent, 'id' | 'scope' | 'projectId'>

export interface AgentGrowthStoreOptions {
  readonly memoryStore?: AgentMemoryStore
  readonly domainMapStore?: ProjectDomainMapStore
  readonly skillStore?: AgentSkillStore
  readonly resolveAgent?: (agentId: string, projectId: string | null) => GrowthAgent
}

export interface GrowthAssetWriteOptions {
  readonly source?: AgentMemoryWriteSource
  readonly expectedRevision?: number | null
}

function ignoreMissing(error: unknown): null {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
    throw error
  }
  return null
}

export class GrowthAssetStore {
  private readonly memoryStore: AgentMemoryStore
  private readonly domainMapStore: ProjectDomainMapStore
  private readonly skillStore: AgentSkillStore
  private readonly customResolveAgent?: AgentGrowthStoreOptions['resolveAgent']

  constructor(
    private readonly db: DatabaseSync,
    private readonly paths: CowooPaths,
    options?: AgentGrowthStoreOptions
  ) {
    this.memoryStore = options?.memoryStore ?? new AgentMemoryStore(paths, { db })
    this.domainMapStore = options?.domainMapStore ?? new ProjectDomainMapStore(paths)
    this.skillStore = options?.skillStore ?? new AgentSkillStore(paths)
    this.customResolveAgent = options?.resolveAgent
  }

  private resolveAgent(agentId: string, projectId: string | null): GrowthAgent {
    if (this.customResolveAgent) {
      return this.customResolveAgent(agentId, projectId)
    }

    try {
      const row = this.db
        .prepare('SELECT id, scope, project_id FROM agents WHERE id = ?')
        .get(agentId) as DbRow | undefined
      if (row) {
        return {
          id: row.id as string,
          scope: row.scope as Agent['scope'],
          projectId: (row.project_id as string | null) ?? null
        }
      }
    } catch {
      // Minimal test databases may run only the growth migration without core tables.
    }

    return { id: agentId, scope: projectId ? 'project' : 'global', projectId }
  }

  private memoryKeyForRevision(
    revision: Pick<AgentAssetRevision, 'assetKind' | 'assetKey'>
  ): string {
    if (revision.assetKind === 'memory_index') {
      return MEMORY_INDEX_KEY
    }
    return memoryTopicKeyFromAssetKey(revision.assetKey)
  }

  async isMemoryAssetForgotten(
    revision: Pick<AgentAssetRevision, 'assetKind' | 'assetKey' | 'agentId' | 'projectId'>
  ): Promise<boolean> {
    if (revision.assetKind !== 'memory_index' && revision.assetKind !== 'memory_topic') {
      return false
    }

    const agent = this.resolveAgent(revision.agentId, revision.projectId)
    return this.memoryStore.isMemoryKeyForgotten(agent, this.memoryKeyForRevision(revision))
  }

  async readMemoryAssetSnapshot(
    revision: Pick<AgentAssetRevision, 'assetKind' | 'assetKey' | 'agentId' | 'projectId'>
  ): Promise<AgentMemoryEntrySnapshot | null> {
    if (revision.assetKind !== 'memory_index' && revision.assetKind !== 'memory_topic') {
      return null
    }

    const agent = this.resolveAgent(revision.agentId, revision.projectId)
    return this.memoryStore.readEntrySnapshot(agent, this.memoryKeyForRevision(revision))
  }

  async requireUnchangedAsset(
    revision: RecordAssetRevisionInput & { agentId: string; projectId: string | null }
  ): Promise<{ revision: number | null } | null> {
    const snapshot = await this.readMemoryAssetSnapshot(revision)
    const content = snapshot ? snapshot.content : await this.readCurrentAssetContent(revision)

    if (
      content !== revision.beforeContent ||
      (revision.beforeScopeSummary != null &&
        this.readScopeSummary(revision.agentId) !== revision.beforeScopeSummary)
    ) {
      throw new Error(`Asset changed while preparing distillation: ${revision.assetKey}`)
    }

    return snapshot ? { revision: snapshot.revision } : null
  }

  readScopeSummary(agentId: string): string | null {
    const row = this.db.prepare('SELECT scope_summary FROM agents WHERE id = ?').get(agentId)
    return (row?.scope_summary as string | undefined) ?? null
  }

  writeScopeSummary(agentId: string, summary: string): void {
    this.db
      .prepare('UPDATE agents SET scope_summary = ?, updated_at = ? WHERE id = ?')
      .run(summary, Date.now(), agentId)
  }

  async readCurrentAssetContent(
    revision: Pick<AgentAssetRevision, 'assetKind' | 'assetKey' | 'agentId' | 'projectId'>
  ): Promise<string | null> {
    if (revision.assetKind === 'domain_map') {
      if (!revision.projectId) {
        throw new Error('Domain map revision missing projectId')
      }
      return this.domainMapStore.readSnapshot(revision.projectId)
    }

    const agent = this.resolveAgent(revision.agentId, revision.projectId)

    switch (revision.assetKind) {
      case 'identity':
        return this.memoryStore.readIdentitySnapshot(agent)
      case 'memory_index':
        return this.memoryStore.readMemoryIndexSnapshot(agent)
      case 'memory_topic':
        return this.memoryStore.readTopicMemory(agent, this.memoryKeyForRevision(revision))
      case 'skill':
        return (await this.skillStore.readSkill(agent, revision.assetKey))?.content ?? null
    }
  }

  async writeAssetRevision(
    revision: AgentAssetRevision,
    options?: GrowthAssetWriteOptions
  ): Promise<void> {
    if (revision.beforeContent !== revision.afterContent) {
      await this.writeAssetContent(revision, revision.afterContent, options)
    }

    if (revision.afterScopeSummary != null) {
      this.writeScopeSummary(revision.agentId, revision.afterScopeSummary)
    }
  }

  async writeAssetContent(
    revision: AgentAssetRevision,
    content: string | null,
    options?: GrowthAssetWriteOptions
  ): Promise<void> {
    if (revision.assetKind === 'domain_map') {
      if (!revision.projectId) {
        throw new Error(`Domain map revision ${revision.id} missing projectId`)
      }
      if (content === null) {
        await this.domainMapStore.delete(revision.projectId)
      } else {
        await this.domainMapStore.write(revision.projectId, content)
      }
      return
    }

    const agent = this.resolveAgent(revision.agentId, revision.projectId)
    const writeOptions = {
      ...(options?.source !== undefined && { source: options.source }),
      ...(options?.expectedRevision !== undefined && {
        expectedRevision: options.expectedRevision
      })
    }

    if (content === null) {
      if (revision.assetKind === 'identity') {
        const dir = agentRootDir(this.paths, agent.scope, agent.id, agent.projectId)
        await unlink(join(dir, 'IDENTITY.md')).catch(ignoreMissing)
      } else if (revision.assetKind === 'memory_index') {
        await this.memoryStore.deleteMemoryIndex(agent, writeOptions)
      } else if (revision.assetKind === 'memory_topic') {
        await this.memoryStore.deleteTopicMemory(
          agent,
          this.memoryKeyForRevision(revision),
          writeOptions
        )
      } else {
        await this.skillStore.deleteSkill(agent, revision.assetKey)
      }
      return
    }

    if (revision.assetKind === 'identity') {
      await this.memoryStore.writeIdentity(agent, content)
    } else if (revision.assetKind === 'memory_index') {
      await this.memoryStore.writeMemoryIndex(agent, content, writeOptions)
    } else if (revision.assetKind === 'memory_topic') {
      await this.memoryStore.writeTopicMemory(
        agent,
        this.memoryKeyForRevision(revision),
        content,
        writeOptions
      )
    } else {
      await this.skillStore.writeSkill(agent, revision.assetKey, content)
    }
  }
}
