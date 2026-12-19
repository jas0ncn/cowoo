import type { Dirent } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { WOO_AGENT_ID, type MemorySubject } from '@cowoo/shared'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { MemoryError } from '../memory/memory-reader.js'
import { MemoryStore, type MemoryWriter } from '../memory/memory-store.js'
import {
  MEMORY_INDEX_ASSET_KEY,
  MEMORY_INDEX_KEY,
  TOPIC_SLUG_PATTERN,
  memoryEntryScope,
  memoryEntryTitle,
  type MemoryAgent
} from './agent-memory-keys.js'
import {
  UnsafeAgentMemoryError,
  resolveSafeAgentMemoryDir,
  readSafeAgentMemoryFile
} from './agent-memory-files.js'

export type AgentMemoryImportOutcome = 'imported' | 'skipped' | 'missing' | 'rejected' | 'failed'

export interface AgentMemoryImportFailure {
  readonly agentId: string
  readonly source: string
  readonly outcome: 'rejected' | 'failed'
  readonly reason:
    | 'unsafe_directory'
    | 'unsafe_file'
    | 'file_changed'
    | 'invalid'
    | 'conflict'
    | 'forbidden'
    | 'not_found'
    | 'read_error'
    | 'write_error'
}

export interface AgentMemoryImportReport {
  readonly agentsConsidered: number
  readonly imported: number
  readonly skipped: number
  readonly missing: number
  readonly rejected: number
  readonly failed: number
  readonly failures: readonly AgentMemoryImportFailure[]
}

export interface AgentMemoryImportLogEvent {
  readonly event:
    | 'agent_memory_import_started'
    | 'agent_memory_import_source_failed'
    | 'agent_memory_import_finished'
  readonly [key: string]: unknown
}

export interface AgentMemoryImporterOptions {
  readonly paths: CowooPaths
  readonly db: DatabaseSync
  readonly memoryStore?: MemoryStore
  readonly now?: () => number
  readonly log?: (event: AgentMemoryImportLogEvent) => void
}

interface LegacySource {
  readonly source: string
  readonly importKey: string
  readonly operationId: string
  readonly key: string
  readonly title: string
  readonly pinned: boolean
  readonly content: string
}

function importKeyFor(source: string): string {
  return `legacy-agent-memory:${source}`
}

function operationIdFor(source: string): string {
  return `legacy-agent-memory-import:${source}`
}

function sourceName(key: string): string {
  return key === MEMORY_INDEX_KEY ? 'index' : `topic:${key}`
}

function classifyFailure(
  error: unknown,
  defaultReason: 'read_error' | 'write_error'
): { outcome: 'rejected' | 'failed'; reason: AgentMemoryImportFailure['reason'] } {
  if (error instanceof UnsafeAgentMemoryError) {
    if (error.message.includes('changed')) {
      return { outcome: 'failed', reason: 'file_changed' }
    }
    return { outcome: 'rejected', reason: 'unsafe_file' }
  }

  if (error instanceof MemoryError) {
    if (error.status === 'invalid') {
      return { outcome: 'rejected', reason: 'invalid' }
    }
    if (error.status === 'conflict') {
      return { outcome: 'rejected', reason: 'conflict' }
    }
    if (error.status === 'forbidden') {
      return { outcome: 'rejected', reason: 'forbidden' }
    }
    return { outcome: 'rejected', reason: 'not_found' }
  }

  if ((error as { name?: string } | undefined)?.name === 'ZodError') {
    return { outcome: 'rejected', reason: 'invalid' }
  }

  return { outcome: 'failed', reason: defaultReason }
}

function normalizeScope(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function listImportAgents(db: DatabaseSync): MemoryAgent[] {
  const rows = db
    .prepare('SELECT id, scope, project_id FROM agents WHERE id != ? ORDER BY id')
    .all(WOO_AGENT_ID) as Array<{
    id: string
    scope: MemoryAgent['scope']
    project_id: string | null
  }>

  return rows.map((row) => ({
    id: row.id,
    scope: row.scope,
    projectId: normalizeScope(row.project_id)
  }))
}

export class AgentMemoryImporter {
  private readonly memoryStore: MemoryStore

  constructor(private readonly options: AgentMemoryImporterOptions) {
    this.memoryStore = options.memoryStore ?? new MemoryStore(options.db, options.now)
  }

  async run(): Promise<AgentMemoryImportReport> {
    const agents = listImportAgents(this.options.db)
    const failures: AgentMemoryImportFailure[] = []
    let imported = 0
    let skipped = 0
    let missing = 0
    let rejected = 0
    let failed = 0

    this.options.log?.({ event: 'agent_memory_import_started', agents: agents.length })

    const reject = (
      agent: MemoryAgent,
      source: string,
      outcome: 'rejected' | 'failed',
      reason: AgentMemoryImportFailure['reason']
    ): void => {
      if (outcome === 'rejected') {
        rejected++
      } else {
        failed++
      }

      failures.push({ agentId: agent.id, source, outcome, reason })
      this.options.log?.({
        event: 'agent_memory_import_source_failed',
        agentId: agent.id,
        source,
        outcome,
        reason
      })
    }

    for (const agent of agents) {
      if (agent.id === WOO_AGENT_ID) {
        continue
      }

      const subject: MemorySubject = { ownerType: 'agent', ownerId: agent.id }
      const actor: MemoryWriter = { role: 'desktop', subject }
      let memoryDir: string
      try {
        memoryDir = await resolveSafeAgentMemoryDir(this.options.paths, agent, true)
      } catch (error) {
        reject(
          agent,
          'memory',
          error instanceof UnsafeAgentMemoryError ? 'rejected' : 'failed',
          error instanceof UnsafeAgentMemoryError ? 'unsafe_directory' : 'read_error'
        )
        continue
      }

      let entries: Dirent[]
      try {
        entries = await readdir(memoryDir, { withFileTypes: true })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          continue
        }
        reject(agent, 'memory', 'failed', 'read_error')
        continue
      }

      const pending: LegacySource[] = []
      const projectId = memoryEntryScope(agent)
      const collect = async (key: string, file: string, pinned: boolean): Promise<void> => {
        const source = sourceName(key)
        const importKey = importKeyFor(source)
        if (this.memoryStore.imported(subject, importKey)) {
          skipped++
          return
        }

        try {
          const content = await readSafeAgentMemoryFile(file)
          if (content === null) {
            missing++
            return
          }

          pending.push({
            source,
            importKey,
            operationId: operationIdFor(source),
            key,
            title: memoryEntryTitle(key),
            pinned,
            content
          })
        } catch (error) {
          if (error instanceof UnsafeAgentMemoryError) {
            const changed = error.message.includes('changed')
            reject(
              agent,
              source,
              changed ? 'failed' : 'rejected',
              changed ? 'file_changed' : 'unsafe_file'
            )
          } else {
            reject(agent, source, 'failed', 'read_error')
          }
        }
      }

      await collect(MEMORY_INDEX_KEY, join(memoryDir, MEMORY_INDEX_ASSET_KEY), true)
      const topicNames = entries
        .filter(
          (entry) =>
            !entry.isDirectory() &&
            entry.name.endsWith('.md') &&
            entry.name.toLowerCase() !== MEMORY_INDEX_ASSET_KEY.toLowerCase()
        )
        .map((entry) => entry.name.slice(0, -3))
        .filter((topic) => TOPIC_SLUG_PATTERN.test(topic))
        .toSorted()

      for (const topic of topicNames) {
        await collect(topic, join(memoryDir, `${topic}.md`), false)
      }

      for (const source of pending) {
        try {
          this.memoryStore.apply(
            actor,
            source.operationId,
            {
              action: 'create',
              source: 'manual',
              draft: {
                title: source.title,
                content: source.content,
                kind: 'knowledge',
                form: 'note',
                key: source.key,
                pinned: source.pinned,
                ...(projectId !== undefined && { projectId })
              }
            },
            { importKey: source.importKey }
          )
          imported++
        } catch (error) {
          const failure = classifyFailure(error, 'write_error')
          reject(agent, source.source, failure.outcome, failure.reason)
        }
      }
    }

    const report: AgentMemoryImportReport = {
      agentsConsidered: agents.length,
      imported,
      skipped,
      missing,
      rejected,
      failed,
      failures
    }

    this.options.log?.({
      event: 'agent_memory_import_finished',
      agentsConsidered: report.agentsConsidered,
      imported: report.imported,
      skipped: report.skipped,
      missing: report.missing,
      rejected: report.rejected,
      failed: report.failed
    })

    return report
  }
}

export function importLegacyAgentMemory(
  options: AgentMemoryImporterOptions
): Promise<AgentMemoryImportReport> {
  return new AgentMemoryImporter(options).run()
}
