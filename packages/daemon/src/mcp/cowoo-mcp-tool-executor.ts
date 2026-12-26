import {
  NATIVE_GROUP_HISTORY_MCP_TOOLS,
  executeNativeGroupHistoryTool,
  isNativeGroupHistoryTool
} from './native-group-history-mcp-tools.js'
import { isHiddenThread } from '../connectors/connector-native-group-visibility.js'
import { CONNECTOR_MUTATING_MCP_TOOLS } from './connector-mcp-contract.js'
import type { ProjectRepository } from '../db/project-repository.js'
import type { DatabaseSync } from 'node:sqlite'
import {
  CreateAgentToolInputSchema,
  type Agent,
  type Automation,
  type CreateManagedAgentInput,
  type DiscussionMessage,
  type HandoffEvent,
  type Message,
  type MessageOrigin,
  type Thread,
  type ThreadDiscussion,
  type WorkingAgentItem,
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
import type { AgentMemoryStore } from '../agents/agent-memory-store.js'
import {
  COWOO_MCP_TOOL_NAMES,
  SetThreadTitleInputSchema,
  SetupThreadWorktreeToolInputSchema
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
} from './cowoo-mcp-tool-catalog.js'
import { isDirectThread, isProjectManager } from './cowoo-mcp-caller.js'
import { executeThreadConversationTool } from './thread-conversation-mcp-tools.js'
import { executeWorkAwarenessMcpTool } from './work-awareness-mcp-tools.js'
import {
  executeThreadAttachmentMcpTool,
  isThreadAttachmentMcpTool
} from './thread-attachment-mcp-tools.js'
import type { ThreadArtifactService } from '../workspace/artifacts/thread-artifact-service.js'
import type { SessionContextService } from '../chat/session-history/session-context-loader.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { hasThreadAttachments } from '../workspace/thread-attachments.js'
import { executeGrowthMcpTool, isGrowthMcpTool, type GrowthMcpDeps } from './growth-mcp-tools.js'
import {
  DISCUSSION_MCP_TOOL_NAMES,
  DISCUSSION_MCP_TOOLS,
  executeDiscussionMcpTool,
  isDiscussionMcpTool
} from './discussion-mcp-tools.js'

export type { CowooMcpToolDefinition } from './cowoo-mcp-tool-catalog.js'

export interface CowooMcpCallerContext {
  readonly projectId: string
  readonly threadId: string
  readonly agentId: string
  readonly sourceMessageId: string
}

export type CowooMcpTurnAction = 'send_message' | 'send_to_peer' | 'close_discussion'

export interface CowooMcpToolResult {
  readonly isError?: boolean
  readonly content: ReadonlyArray<{ readonly type: 'text'; readonly text: string }>
}

export interface CowooMcpExecutorDeps extends ConnectorMcpDeps, GrowthMcpDeps {
  readonly repository?: ProjectRepository
  readonly artifactService?: ThreadArtifactService
  readonly getActiveTurnOrigin?: (caller: CowooMcpCallerContext) => MessageOrigin | undefined
  readonly getActiveTurnTrigger?: (caller: CowooMcpCallerContext) => string | undefined
  readonly listWorkingAgents?: (caller: CowooMcpCallerContext) => readonly WorkingAgentItem[]
  readonly onThreadCreated?: (thread: Thread) => void
  readonly memoryStore: AgentMemoryStore
  readonly paths?: CowooPaths
  readonly automationStore?: AutomationStore
  readonly onAutomationUpdated?: (automation: Automation) => void
  readonly onAutomationDeleted?: (automationId: string) => void
  readonly sessionContextService?: SessionContextService
  readonly onSetThreadTitle?: (caller: CowooMcpCallerContext, title: string) => boolean
  readonly canUseTurnConversation?: (caller: CowooMcpCallerContext) => boolean
  readonly onMessagePublished?: (message: Message) => void
  readonly onPublicDeliveriesCommitted?: (threadId: string) => void
  readonly onHandoffQueued?: (handoff: HandoffEvent) => void
  readonly onDiscussionStarted?: (discussion: ThreadDiscussion) => void
  readonly onDiscussionUpdated?: (discussion: ThreadDiscussion) => void
  readonly onDiscussionMessageAdded?: (
    threadId: string,
    discussionId: string,
    message: DiscussionMessage
  ) => void
  readonly onDiscussionClosed?: (discussion: ThreadDiscussion) => void
  readonly onDiscussionPeerMessageCommitted?: (threadId: string) => void
  readonly onAgentPublicMessage?: (threadId: string, waitForHuman: boolean) => void
  readonly onTurnAction?: (caller: CowooMcpCallerContext, action: CowooMcpTurnAction) => void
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

function textResult(text: string, isError = false): CowooMcpToolResult {
  return { isError, content: [{ type: 'text', text }] }
}

const nativeGroupBlockedTools = new Set([
  'set_thread_title',
  'create_thread',
  'setup_thread_worktree',
  'create_agent',
  'read_thread_messages',
  'read_my_thread_work',
  'list_my_work',
  'list_project_work',
  'read_agent_thread_work',
  'read_session_context',
  'search_session_context',
  ...Object.values(DISCUSSION_MCP_TOOL_NAMES)
])
const collaboratorBlockedTools = new Set([
  'update_identity',
  'write_memory',
  'delete_memory',
  'write_domain_map',
  'write_agent_skill',
  'delete_agent_skill',
  'create_automation',
  'update_automation',
  'delete_automation',
  'run_automation',
  ...CONNECTOR_MUTATING_MCP_TOOLS
])

function isNativeGroupToolAllowed(name: string, origin?: MessageOrigin): boolean {
  return (
    !nativeGroupBlockedTools.has(name) &&
    (origin?.senderTrustTier === 'owner' || !collaboratorBlockedTools.has(name))
  )
}

export function listCowooMcpToolsForCaller(
  db: DatabaseSync,
  caller: CowooMcpCallerContext,
  sessionContextService?: SessionContextService,
  origin?: MessageOrigin
): CowooMcpToolDefinition[] {
  const isDirect = isDirectThread(db, caller.threadId)
  // Keep task-thread MCP tool schemas stable across turns so KV prompt caches stay intact.
  const tools = BASE_COWOO_MCP_TOOLS.filter((tool) => {
    if (isDirect && tool.name === COWOO_MCP_TOOL_NAMES.setThreadTitle) {
      return false
    }
    return true
  })
  const withAutomations = [
    ...tools,
    ...AUTOMATION_MCP_TOOLS,
    ...listConnectorMcpToolsForCaller(db, caller)
  ]
  const withSessionTools = sessionContextService?.hasAuthorizedSessionsForThread(caller.threadId)
    ? [...withAutomations, ...SESSION_CONTEXT_COWOO_MCP_TOOLS]
    : withAutomations
  const withWorktree = isDirect
    ? withSessionTools
    : [...withSessionTools, WORKTREE_COWOO_MCP_TOOL, ...DISCUSSION_MCP_TOOLS]
  const withSelfWork = [...withWorktree, ...SELF_WORK_AWARENESS_MCP_TOOLS]
  const withAttachments = hasThreadAttachments(db, caller.threadId)
    ? [...withSelfWork, ...THREAD_ATTACHMENT_MCP_TOOLS]
    : withSelfWork
  const available = isProjectManager(db, caller)
    ? [...withAttachments, CREATE_AGENT_COWOO_MCP_TOOL, ...COORDINATOR_WORK_AWARENESS_MCP_TOOLS]
    : withAttachments
  return isHiddenThread(db, caller.threadId)
    ? [
        ...available.filter(({ name }) => isNativeGroupToolAllowed(name, origin)),
        ...(origin?.nativeGroupBotId ? NATIVE_GROUP_HISTORY_MCP_TOOLS : [])
      ]
    : available
}

export async function executeCowooMcpTool(
  deps: CowooMcpExecutorDeps,
  caller: CowooMcpCallerContext,
  toolName: string,
  rawArgs: unknown,
  invocationId?: string
): Promise<CowooMcpToolResult> {
  const callerAgent = loadAgentById(deps.db, caller.agentId)
  if (!callerAgent) {
    return textResult(`Unknown caller agent: ${caller.agentId}`, true)
  }

  // Enforce project boundary for project/builtin agents.
  if (callerAgent.scope !== 'global' && callerAgent.projectId !== caller.projectId) {
    return textResult('Caller agent does not belong to the active project.', true)
  }

  if (
    isHiddenThread(deps.db, caller.threadId) &&
    !isNativeGroupToolAllowed(toolName, deps.getActiveTurnOrigin?.(caller))
  ) {
    return textResult('This tool is unavailable in this Feishu group turn.', true)
  }
  if (isNativeGroupHistoryTool(toolName)) {
    return executeNativeGroupHistoryTool({
      manager: deps.connectorManager,
      paths: deps.paths,
      caller,
      activeBotId: deps.getActiveTurnOrigin?.(caller)?.nativeGroupBotId,
      name: toolName,
      args: rawArgs
    })
  }
  try {
    const conversation = await executeThreadConversationTool(
      deps,
      caller,
      toolName,
      rawArgs,
      invocationId
    )
    if (conversation) return conversation

    if (isDiscussionMcpTool(toolName)) {
      return executeDiscussionMcpTool(deps, caller, toolName, rawArgs, invocationId)
    }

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
    if (isGrowthMcpTool(toolName)) {
      return await executeGrowthMcpTool(deps, caller, callerAgent, toolName, rawArgs)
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
        const threadRow = deps.db
          .prepare('SELECT local_workspace_subpath FROM threads WHERE id = ? AND project_id = ?')
          .get(caller.threadId, caller.projectId) as
          | { local_workspace_subpath: string | null }
          | undefined
        if (threadRow?.local_workspace_subpath) {
          return textResult(
            'Threads with a custom local working directory cannot switch to worktree mode.',
            true
          )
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
