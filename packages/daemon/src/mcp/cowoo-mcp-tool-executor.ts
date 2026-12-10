import { handoffConfirmation } from '../prompts/handoff-prompt.js'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  buildAgentPairKey,
  CreateAgentToolInputSchema,
  type Agent,
  type Automation,
  type CreateManagedAgentInput,
  type HandoffEvent,
  type WorktreeRef
} from '@cowoo/shared'
import type { AutomationStore } from '../automations/automation-store.js'
import {
  AUTOMATION_MCP_TOOLS,
  executeAutomationMcpTool,
  isAutomationMcpTool
} from './automation-mcp-tools.js'
import {
  executeConnectorMcpTool,
  isConnectorMcpTool,
  listConnectorMcpToolsForCaller,
  type ConnectorMcpDeps
} from './connector-mcp-tools.js'
import { rowToAgent, type AgentRow } from '../db/row-mappers.js'
import type { AgentMemoryStore } from '../memory/agent-memory-store.js'
import {
  COWOO_MCP_TOOL_NAMES,
  DeleteMemoryToolInputSchema,
  HandoffToAgentToolInputSchema,
  ReadMemoryToolInputSchema,
  SetThreadTitleInputSchema,
  SetupThreadWorktreeToolInputSchema,
  UpdateIdentityToolInputSchema,
  WriteMemoryToolInputSchema
} from './cowoo-mcp-contract.js'
import {
  BASE_COWOO_MCP_TOOLS,
  COORDINATOR_WORK_AWARENESS_MCP_TOOLS,
  CREATE_AGENT_COWOO_MCP_TOOL,
  SELF_WORK_AWARENESS_MCP_TOOLS,
  SESSION_CONTEXT_COWOO_MCP_TOOLS,
  THREAD_ATTACHMENT_MCP_TOOLS,
  WORKTREE_COWOO_MCP_TOOL,
  type CowooMcpToolDefinition
} from '../prompts/cowoo-mcp-tool-catalog.js'
import { isDirectThread, isProjectManager } from './cowoo-mcp-caller.js'
import { executeWorkAwarenessMcpTool } from './work-awareness-mcp-tools.js'
import {
  executeThreadAttachmentMcpTool,
  isThreadAttachmentMcpTool
} from './thread-attachment-mcp-tools.js'
import type { SessionContextService } from '../sessions/session-context-loader.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { hasThreadAttachments } from '../workspace/thread-attachments.js'

export type { CowooMcpToolDefinition } from '../prompts/cowoo-mcp-tool-catalog.js'

export interface CowooMcpCallerContext {
  readonly projectId: string
  readonly threadId: string
  readonly agentId: string
  readonly sourceMessageId: string
}

export interface CowooMcpToolResult {
  readonly isError?: boolean
  readonly content: ReadonlyArray<{ readonly type: 'text'; readonly text: string }>
}

export interface CowooMcpExecutorDeps extends ConnectorMcpDeps {
  readonly memoryStore: AgentMemoryStore
  readonly paths?: CowooPaths
  readonly automationStore?: AutomationStore
  readonly onAutomationUpdated?: (automation: Automation) => void
  readonly onAutomationDeleted?: (automationId: string) => void
  readonly sessionContextService?: SessionContextService
  readonly onSetThreadTitle?: (caller: CowooMcpCallerContext, title: string) => boolean
  readonly onHandoffQueued?: (handoff: HandoffEvent) => void
  readonly onIdentityUpdated?: (agentId: string, scopeSummary: string) => void
  readonly onCreateAgents?: (manager: Agent, definitions: CreateManagedAgentInput[]) => Agent[]
  readonly onSetupThreadWorktree?: (input: {
    readonly projectId: string
    readonly threadId: string
    readonly repos: readonly string[]
    readonly branchName: string
  }) => WorktreeRef[] | Promise<WorktreeRef[]>
}

function loadAgentById(db: DatabaseSync, agentId: string): Agent | null {
  const row = db
    .prepare('SELECT * FROM agents WHERE id = ? AND archived_at IS NULL')
    .get(agentId) as AgentRow | undefined
  return row ? rowToAgent(row) : null
}

function findProjectAgentByName(
  db: DatabaseSync,
  projectId: string,
  rawName: string
): Agent | null {
  const normalized = rawName.trim().replace(/^@+/, '').toLowerCase()
  const rows = db
    .prepare(
      `SELECT * FROM agents
       WHERE archived_at IS NULL
         AND (project_id = ? OR id IN (SELECT agent_id FROM project_global_agents WHERE project_id = ?))`
    )
    .all(projectId, projectId) as unknown as AgentRow[]

  const match = rows.find((row) => row.name.toLowerCase() === normalized)
  return match ? rowToAgent(match) : null
}

function textResult(text: string, isError = false): CowooMcpToolResult {
  return { isError, content: [{ type: 'text', text }] }
}

export function listCowooMcpToolsForCaller(
  db: DatabaseSync,
  caller: CowooMcpCallerContext,
  sessionContextService?: SessionContextService
): CowooMcpToolDefinition[] {
  const isDirect = isDirectThread(db, caller.threadId)
  // Keep task-thread MCP tool schemas stable across turns so KV prompt caches stay intact.
  const tools = BASE_COWOO_MCP_TOOLS.filter(
    (tool) =>
      !isDirect ||
      (tool.name !== COWOO_MCP_TOOL_NAMES.handoffToAgent &&
        tool.name !== COWOO_MCP_TOOL_NAMES.setThreadTitle)
  )
  const withAutomations = [
    ...tools,
    ...AUTOMATION_MCP_TOOLS,
    ...listConnectorMcpToolsForCaller(db, caller)
  ]
  const withSessionTools = sessionContextService?.hasAuthorizedSessionsForThread(caller.threadId)
    ? [...withAutomations, ...SESSION_CONTEXT_COWOO_MCP_TOOLS]
    : withAutomations
  const withWorktree = isDirect ? withSessionTools : [...withSessionTools, WORKTREE_COWOO_MCP_TOOL]
  const withSelfWork = [...withWorktree, ...SELF_WORK_AWARENESS_MCP_TOOLS]
  const withAttachments = hasThreadAttachments(db, caller.threadId)
    ? [...withSelfWork, ...THREAD_ATTACHMENT_MCP_TOOLS]
    : withSelfWork
  return isProjectManager(db, caller)
    ? [...withAttachments, CREATE_AGENT_COWOO_MCP_TOOL, ...COORDINATOR_WORK_AWARENESS_MCP_TOOLS]
    : withAttachments
}

export async function executeCowooMcpTool(
  deps: CowooMcpExecutorDeps,
  caller: CowooMcpCallerContext,
  toolName: string,
  rawArgs: unknown
): Promise<CowooMcpToolResult> {
  const callerAgent = loadAgentById(deps.db, caller.agentId)
  if (!callerAgent) {
    return textResult(`Unknown caller agent: ${caller.agentId}`, true)
  }

  // Enforce project boundary for project/builtin agents.
  if (callerAgent.scope !== 'global' && callerAgent.projectId !== caller.projectId) {
    return textResult('Caller agent does not belong to the active project.', true)
  }

  try {
    if (isThreadAttachmentMcpTool(toolName)) {
      const attachmentResult = await executeThreadAttachmentMcpTool(deps, caller, toolName, rawArgs)
      if (attachmentResult) return attachmentResult
    }
    const workResult = executeWorkAwarenessMcpTool(deps, caller, toolName, rawArgs)
    if (workResult) return workResult
    if (isAutomationMcpTool(toolName)) {
      return executeAutomationMcpTool(deps, caller, toolName, rawArgs)
    }
    if (isConnectorMcpTool(toolName)) {
      return executeConnectorMcpTool(deps, caller, toolName, rawArgs)
    }
    switch (toolName) {
      case COWOO_MCP_TOOL_NAMES.setThreadTitle: {
        const parsed = SetThreadTitleInputSchema.safeParse(rawArgs)
        if (!parsed.success)
          return textResult('Provide a short title of up to 120 characters.', true)
        return deps.onSetThreadTitle?.(caller, parsed.data.title)
          ? textResult('Thread title saved.')
          : textResult('Title unavailable or unchanged.')
      }
      case COWOO_MCP_TOOL_NAMES.updateIdentity: {
        const parsed = UpdateIdentityToolInputSchema.safeParse(rawArgs)
        if (!parsed.success) {
          return textResult(`Invalid arguments: ${parsed.error.message}`, true)
        }
        await deps.memoryStore.writeIdentity(callerAgent, parsed.data.identity_md)
        deps.db
          .prepare('UPDATE agents SET scope_summary = ?, updated_at = ? WHERE id = ?')
          .run(parsed.data.scope_summary, Date.now(), callerAgent.id)
        deps.onIdentityUpdated?.(callerAgent.id, parsed.data.scope_summary)
        return textResult(
          `Identity updated for "${callerAgent.name}". Project Roster scope_summary is now: "${parsed.data.scope_summary}".`
        )
      }

      case COWOO_MCP_TOOL_NAMES.writeMemory: {
        const parsed = WriteMemoryToolInputSchema.safeParse(rawArgs)
        if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
        const topic = parsed.data.topic.toLowerCase()
        if (topic === 'index' || topic === 'memory') {
          await deps.memoryStore.writeMemoryIndex(callerAgent, parsed.data.content)
          return textResult(`Updated MEMORY.md index for "${callerAgent.name}".`)
        }
        await deps.memoryStore.writeTopicMemory(callerAgent, topic, parsed.data.content)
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
        const removed = await deps.memoryStore.deleteTopicMemory(callerAgent, parsed.data.topic)
        return textResult(
          removed
            ? `Deleted memory topic "${parsed.data.topic}".`
            : `Memory topic "${parsed.data.topic}" did not exist.`
        )
      }

      case COWOO_MCP_TOOL_NAMES.handoffToAgent: {
        if (
          deps.db
            .prepare('SELECT 1 FROM threads WHERE id = ? AND direct_agent_id IS NOT NULL')
            .get(caller.threadId)
        ) {
          return textResult('Handoffs are unavailable in direct conversations.', true)
        }
        const parsed = HandoffToAgentToolInputSchema.safeParse(rawArgs)
        if (!parsed.success) {
          return textResult(`Invalid arguments: ${parsed.error.message}`, true)
        }
        const target = findProjectAgentByName(deps.db, caller.projectId, parsed.data.to)
        if (!target) {
          return textResult(`Target agent "${parsed.data.to}" was not found in this project.`, true)
        }
        if (target.id === callerAgent.id) {
          return textResult('Cannot hand off a task to yourself.', true)
        }

        const now = Date.now()
        const handoff: HandoffEvent = {
          id: randomUUID(),
          threadId: caller.threadId,
          sourceMessageId: caller.sourceMessageId,
          fromAgentId: callerAgent.id,
          toAgentId: target.id,
          pairKey: buildAgentPairKey(callerAgent.id, target.id),
          title: parsed.data.title,
          content: parsed.data.content,
          refs: parsed.data.refs,
          status: 'queued',
          createdAt: now
        }

        deps.db
          .prepare(
            `INSERT INTO handoff_events
              (id, thread_id, source_message_id, from_agent_id, to_agent_id, pair_key, title, content, refs_json, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            handoff.id,
            handoff.threadId,
            handoff.sourceMessageId,
            handoff.fromAgentId,
            handoff.toAgentId,
            handoff.pairKey,
            handoff.title,
            handoff.content,
            JSON.stringify(handoff.refs),
            handoff.status,
            handoff.createdAt
          )

        deps.onHandoffQueued?.(handoff)
        return textResult(handoffConfirmation(target.name))
      }

      case COWOO_MCP_TOOL_NAMES.createAgent: {
        if (!isProjectManager(deps.db, caller)) {
          return textResult('Only the current project coordinator may create teammates.', true)
        }
        const activeTurn = deps.db
          .prepare(`
          SELECT 1 FROM messages m JOIN threads t ON t.id = m.thread_id
          WHERE t.project_id = ? AND t.id = ? AND m.id = ?
            AND m.sender_type = 'agent' AND m.sender_agent_id = ? AND m.status = 'streaming'
            AND EXISTS (
              SELECT 1 FROM messages u WHERE u.thread_id = m.thread_id
                AND u.sender_type = 'user' AND u.created_at <= m.created_at
            )
        `)
          .get(caller.projectId, caller.threadId, caller.sourceMessageId, callerAgent.id)
        if (!activeTurn || !deps.onCreateAgents) {
          return textResult(
            'Agent creation requires an active coordinator turn responding to the user in this project.',
            true
          )
        }
        const parsed = CreateAgentToolInputSchema.safeParse(rawArgs)
        if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
        const definitions = 'agents' in parsed.data ? parsed.data.agents : [parsed.data]
        const agents = deps
          .onCreateAgents(callerAgent, definitions)
          .map(({ id, name, engine, model, scopeSummary }) => ({
            id,
            name,
            engine,
            model,
            scopeSummary
          }))
        return textResult(JSON.stringify('agents' in parsed.data ? { agents } : agents[0]))
      }

      case COWOO_MCP_TOOL_NAMES.setupThreadWorktree: {
        if (isDirectThread(deps.db, caller.threadId)) {
          return textResult('Thread worktrees cannot be provisioned from a direct chat.', true)
        }
        const parsed = SetupThreadWorktreeToolInputSchema.safeParse(rawArgs)
        if (!parsed.success) {
          return textResult(`Invalid arguments: ${parsed.error.message}`, true)
        }
        if (!deps.onSetupThreadWorktree) {
          return textResult(
            `Worktree request validated for repos [${parsed.data.repos.join(', ')}].`
          )
        }
        const worktrees = await deps.onSetupThreadWorktree({
          projectId: caller.projectId,
          threadId: caller.threadId,
          repos: parsed.data.repos,
          branchName: parsed.data.branch_name
        })
        const summary = worktrees
          .map((wt) => `- ./${wt.repoName} (branch ${wt.branch}) -> ${wt.path}`)
          .join('\n')
        return textResult(`Provisioned isolated thread worktrees:\n${summary}`)
      }

      default:
        return textResult(`Unknown Cowoo MCP tool: ${toolName}`, true)
    }
  } catch (error) {
    return textResult(error instanceof Error ? error.message : String(error), true)
  }
}
