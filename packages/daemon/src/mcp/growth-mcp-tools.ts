import type { Agent, AgentAssetKind, AgentAssetOperation, AgentGrowthEvent } from '@cowoo/shared'
import type { AgentGrowthStore } from '../agents/agent-growth-store.js'
import {
  deleteAuditedAgentSkill,
  saveAuditedAgentSkill,
  saveAuditedDomainMap
} from '../agents/audited-growth-assets.js'
import { AgentSkillStore } from '../agents/agent-skill-store.js'
import { ProjectDomainMapStore } from '../agents/project-domain-map-store.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { MEMORY_INDEX_SOFT_LINE_CAP } from '../coordinator/turns/agent-system-context.js'
import type { AgentMemoryStore } from '../agents/agent-memory-store.js'
import {
  COWOO_MCP_TOOL_NAMES,
  DeleteAgentSkillToolInputSchema,
  DeleteMemoryToolInputSchema,
  ReadAgentSkillToolInputSchema,
  ReadDomainMapToolInputSchema,
  ReadMemoryToolInputSchema,
  UpdateIdentityToolInputSchema,
  WriteAgentSkillToolInputSchema,
  WriteDomainMapToolInputSchema,
  WriteMemoryToolInputSchema
} from './cowoo-mcp-contract.js'
import type { CowooMcpCallerContext, CowooMcpToolResult } from './cowoo-mcp-tool-executor.js'

const GROWTH_TOOL_NAMES = new Set<string>([
  COWOO_MCP_TOOL_NAMES.updateIdentity,
  COWOO_MCP_TOOL_NAMES.writeMemory,
  COWOO_MCP_TOOL_NAMES.readMemory,
  COWOO_MCP_TOOL_NAMES.listMemories,
  COWOO_MCP_TOOL_NAMES.deleteMemory,
  COWOO_MCP_TOOL_NAMES.readDomainMap,
  COWOO_MCP_TOOL_NAMES.writeDomainMap,
  COWOO_MCP_TOOL_NAMES.readAgentSkill,
  COWOO_MCP_TOOL_NAMES.writeAgentSkill,
  COWOO_MCP_TOOL_NAMES.deleteAgentSkill
])

export interface GrowthMcpDeps {
  readonly paths?: CowooPaths
  readonly growthStore?: AgentGrowthStore
  readonly domainMapStore?: ProjectDomainMapStore
  readonly skillStore?: AgentSkillStore
  readonly onGrowthEventCreated?: (event: AgentGrowthEvent) => void
  readonly onDomainMapUpdated?: (projectId: string) => void
}

export interface HotPathAssetRevisionInput {
  readonly assetKind: AgentAssetKind
  readonly assetKey: string
  readonly operation: AgentAssetOperation
  readonly beforeContent: string | null
  readonly afterContent: string | null
  readonly beforeScopeSummary?: string
  readonly afterScopeSummary?: string
  readonly title: string
  readonly summary: string
}

function textResult(text: string, isError = false): CowooMcpToolResult {
  return { isError, content: [{ type: 'text', text }] }
}

export function isGrowthMcpTool(toolName: string): boolean {
  return GROWTH_TOOL_NAMES.has(toolName)
}

export function recordHotPathAssetRevision(
  deps: GrowthMcpDeps,
  caller: CowooMcpCallerContext,
  callerAgent: Agent,
  input: HotPathAssetRevisionInput
): void {
  if (!deps.growthStore) return
  const event = deps.growthStore.recordGrowthEvent({
    projectId: caller.projectId,
    agentId: callerAgent.id,
    threadId: caller.threadId,
    kind: 'hot_path_update',
    triggerSource: 'mcp',
    title: input.title,
    summary: input.summary,
    metadata: {
      assetKind: input.assetKind,
      assetKey: input.assetKey,
      operation: input.operation
    },
    revisions: [
      {
        projectId: caller.projectId,
        agentId: callerAgent.id,
        assetKind: input.assetKind,
        assetKey: input.assetKey,
        operation: input.operation,
        beforeContent: input.beforeContent,
        afterContent: input.afterContent,
        ...(input.beforeScopeSummary !== undefined && {
          beforeScopeSummary: input.beforeScopeSummary,
          afterScopeSummary: input.afterScopeSummary ?? null
        })
      }
    ]
  })
  deps.onGrowthEventCreated?.(event)
}

function resolveDomainMapStore(deps: GrowthMcpDeps): ProjectDomainMapStore | null {
  return deps.domainMapStore ?? (deps.paths ? new ProjectDomainMapStore(deps.paths) : null)
}

function resolveSkillStore(deps: GrowthMcpDeps): AgentSkillStore | null {
  return deps.skillStore ?? (deps.paths ? new AgentSkillStore(deps.paths) : null)
}

interface ExecuteGrowthMcpDeps extends GrowthMcpDeps {
  readonly db: import('node:sqlite').DatabaseSync
  readonly memoryStore: AgentMemoryStore
  readonly onIdentityUpdated?: (agentId: string, scopeSummary: string) => void
}

const LEGACY_ASSET_WRITES = new Set<string>([
  COWOO_MCP_TOOL_NAMES.updateIdentity,
  COWOO_MCP_TOOL_NAMES.writeMemory,
  COWOO_MCP_TOOL_NAMES.deleteMemory
])

export function executeGrowthMcpTool(
  deps: ExecuteGrowthMcpDeps,
  caller: CowooMcpCallerContext,
  callerAgent: Agent,
  toolName: string,
  rawArgs: unknown
): Promise<CowooMcpToolResult> {
  const execute = () => executeGrowthTool(deps, caller, callerAgent, toolName, rawArgs)
  return deps.growthStore && LEGACY_ASSET_WRITES.has(toolName)
    ? deps.growthStore.withAssetMutation(execute)
    : execute()
}

async function executeGrowthTool(
  deps: ExecuteGrowthMcpDeps,
  caller: CowooMcpCallerContext,
  callerAgent: Agent,
  toolName: string,
  rawArgs: unknown
): Promise<CowooMcpToolResult> {
  const actor = {
    agentId: caller.agentId,
    projectId: caller.projectId,
    threadId: caller.threadId,
    triggerSource: 'mcp' as const
  }
  switch (toolName) {
    case COWOO_MCP_TOOL_NAMES.updateIdentity: {
      const parsed = UpdateIdentityToolInputSchema.safeParse(rawArgs)
      if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
      const beforeIdentity = await deps.memoryStore.readIdentitySnapshot(callerAgent)
      const beforeScopeSummary = deps.db
        .prepare('SELECT scope_summary FROM agents WHERE id = ?')
        .get(callerAgent.id)?.scope_summary as string | undefined
      await deps.memoryStore.writeIdentity(callerAgent, parsed.data.identity_md)
      deps.db
        .prepare('UPDATE agents SET scope_summary = ?, updated_at = ? WHERE id = ?')
        .run(parsed.data.scope_summary, Date.now(), callerAgent.id)
      deps.onIdentityUpdated?.(callerAgent.id, parsed.data.scope_summary)
      const operation = beforeIdentity === null ? 'create' : 'update'
      recordHotPathAssetRevision(deps, caller, callerAgent, {
        assetKind: 'identity',
        assetKey: 'IDENTITY.md',
        operation,
        beforeContent: beforeIdentity,
        afterContent: parsed.data.identity_md,
        beforeScopeSummary,
        afterScopeSummary: parsed.data.scope_summary,
        title: operation === 'create' ? 'Created IDENTITY.md' : 'Updated IDENTITY.md',
        summary: `@${callerAgent.name} ${operation === 'create' ? 'created' : 'updated'} role identity.`
      })
      return textResult(
        `Identity updated for "${callerAgent.name}". Project Roster scope_summary is now: "${parsed.data.scope_summary}".`
      )
    }

    case COWOO_MCP_TOOL_NAMES.writeMemory: {
      const parsed = WriteMemoryToolInputSchema.safeParse(rawArgs)
      if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
      const topic = parsed.data.topic.toLowerCase()
      if (topic === 'index' || topic === 'memory') {
        const beforeIndex = await deps.memoryStore.readMemoryIndexSnapshot(callerAgent)
        await deps.memoryStore.writeMemoryIndex(callerAgent, parsed.data.content)
        const operation = beforeIndex === null ? 'create' : 'update'
        recordHotPathAssetRevision(deps, caller, callerAgent, {
          assetKind: 'memory_index',
          assetKey: 'MEMORY.md',
          operation,
          beforeContent: beforeIndex,
          afterContent: parsed.data.content,
          title: operation === 'create' ? 'Created MEMORY.md' : 'Updated MEMORY.md',
          summary: `@${callerAgent.name} ${operation === 'create' ? 'created' : 'updated'} MEMORY.md index.`
        })
        const lineCount = parsed.data.content.split(/\r?\n/).length
        if (lineCount > MEMORY_INDEX_SOFT_LINE_CAP) {
          deps.growthStore?.recordDistillationSignal({
            threadId: caller.threadId,
            agentId: caller.agentId,
            reason: 'memory_cap'
          })
          return textResult(
            `Updated MEMORY.md index for "${callerAgent.name}".\n\n[Soft Cap Warning: MEMORY.md is ${lineCount} lines (soft cap is ${MEMORY_INDEX_SOFT_LINE_CAP}). Move detailed notes into topic notes via write_memory; background Memory GC has been queued.]`
          )
        }
        return textResult(`Updated MEMORY.md index for "${callerAgent.name}".`)
      }
      const beforeTopic = await deps.memoryStore.readTopicMemory(callerAgent, topic)
      await deps.memoryStore.writeTopicMemory(callerAgent, topic, parsed.data.content)
      const operation = beforeTopic === null ? 'create' : 'update'
      recordHotPathAssetRevision(deps, caller, callerAgent, {
        assetKind: 'memory_topic',
        assetKey: topic,
        operation,
        beforeContent: beforeTopic,
        afterContent: parsed.data.content,
        title:
          operation === 'create'
            ? `Created memory topic ${topic}`
            : `Updated memory topic ${topic}`,
        summary: `@${callerAgent.name} ${operation === 'create' ? 'created' : 'updated'} memory/${topic}.md.`
      })
      return textResult(`Saved memory topic "${topic}" for "${callerAgent.name}".`)
    }

    case COWOO_MCP_TOOL_NAMES.readMemory: {
      const parsed = ReadMemoryToolInputSchema.safeParse(rawArgs)
      if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
      const topic = parsed.data.topic.toLowerCase()
      const content =
        topic === 'index' || topic === 'memory'
          ? await deps.memoryStore.readMemoryIndex(callerAgent)
          : await deps.memoryStore.readTopicMemory(callerAgent, topic)
      return textResult(content || `No memory found for topic "${topic}".`)
    }

    case COWOO_MCP_TOOL_NAMES.listMemories: {
      const hasIndex = (await deps.memoryStore.readMemoryIndex(callerAgent)).length > 0
      const topics = await deps.memoryStore.listTopics(callerAgent)
      return textResult(JSON.stringify({ hasIndex, topics }))
    }

    case COWOO_MCP_TOOL_NAMES.deleteMemory: {
      const parsed = DeleteMemoryToolInputSchema.safeParse(rawArgs)
      if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
      const topic = parsed.data.topic.trim().toLowerCase()
      const beforeTopic = await deps.memoryStore.readTopicMemory(callerAgent, topic)
      const removed = await deps.memoryStore.deleteTopicMemory(callerAgent, topic)
      if (removed && beforeTopic !== null) {
        recordHotPathAssetRevision(deps, caller, callerAgent, {
          assetKind: 'memory_topic',
          assetKey: topic,
          operation: 'delete',
          beforeContent: beforeTopic,
          afterContent: null,
          title: `Deleted memory topic ${topic}`,
          summary: `@${callerAgent.name} deleted memory/${topic}.md.`
        })
      }
      return textResult(
        removed
          ? `Deleted memory topic "${parsed.data.topic}".`
          : `Memory topic "${parsed.data.topic}" did not exist.`
      )
    }

    case COWOO_MCP_TOOL_NAMES.readDomainMap: {
      const parsed = ReadDomainMapToolInputSchema.safeParse(rawArgs ?? {})
      if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
      const store = resolveDomainMapStore(deps)
      if (!store) return textResult('Project domain map store is unavailable.', true)
      const content = await store.read(caller.projectId)
      return textResult(content)
    }

    case COWOO_MCP_TOOL_NAMES.writeDomainMap: {
      const parsed = WriteDomainMapToolInputSchema.safeParse(rawArgs)
      if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
      const store = resolveDomainMapStore(deps)
      if (!store) return textResult('Project domain map store is unavailable.', true)

      await saveAuditedDomainMap(
        store,
        deps.growthStore,
        actor,
        parsed.data.content,
        deps.onGrowthEventCreated
      )
      deps.onDomainMapUpdated?.(caller.projectId)
      return textResult('Saved shared project DOMAIN_MAP.md.')
    }

    case COWOO_MCP_TOOL_NAMES.readAgentSkill: {
      const parsed = ReadAgentSkillToolInputSchema.safeParse(rawArgs)
      if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
      const store = resolveSkillStore(deps)
      if (!store) return textResult('Agent skill store is unavailable.', true)

      const doc = await store.readSkill(callerAgent, parsed.data.slug)
      if (!doc) {
        return textResult(`Personal Cowoo skill "${parsed.data.slug}" not found.`, true)
      }
      deps.growthStore?.incrementSkillUsage({
        skillKey: `agent:${callerAgent.id}:${doc.slug}`,
        skillName: doc.name,
        skillScope: 'agent',
        ownerAgentId: callerAgent.id,
        usedByAgentId: callerAgent.id,
        threadId: caller.threadId
      })
      return textResult(doc.content)
    }

    case COWOO_MCP_TOOL_NAMES.writeAgentSkill: {
      const parsed = WriteAgentSkillToolInputSchema.safeParse(rawArgs)
      if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
      const store = resolveSkillStore(deps)
      if (!store) return textResult('Agent skill store is unavailable.', true)

      const saved = await saveAuditedAgentSkill(
        store,
        deps.growthStore,
        actor,
        callerAgent,
        parsed.data.slug,
        parsed.data,
        deps.onGrowthEventCreated
      )
      return textResult(`Saved personal Cowoo skill "${saved.slug}".`)
    }

    case COWOO_MCP_TOOL_NAMES.deleteAgentSkill: {
      const parsed = DeleteAgentSkillToolInputSchema.safeParse(rawArgs)
      if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
      const store = resolveSkillStore(deps)
      if (!store) return textResult('Agent skill store is unavailable.', true)

      const removed = await deleteAuditedAgentSkill(
        store,
        deps.growthStore,
        actor,
        callerAgent,
        parsed.data.slug,
        deps.onGrowthEventCreated
      )
      return textResult(
        removed
          ? `Deleted personal Cowoo skill "${parsed.data.slug}".`
          : `Personal Cowoo skill "${parsed.data.slug}" did not exist.`
      )
    }

    default:
      return textResult(`Unknown growth MCP tool: ${toolName}`, true)
  }
}
