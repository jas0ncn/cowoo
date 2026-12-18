import type { CowooMcpExecutorDeps } from '../mcp/cowoo-mcp-tool-executor.js'
import { usageRepositoryCount, type DaemonWsEvent } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { AutomationStore } from '../automations/automation-store.js'
import type { ConnectorManager } from '../connectors/connector-manager.js'
import { createManagedAgents } from '../agents/project-agent-store.js'
import type { LocalApprovalRequest } from '../coordinator/turns/pending-interaction-registry.js'
import type { ProjectRepository } from '../db/project-repository.js'
import { AUTOMATION_MCP_TOOL_NAMES } from '../mcp/automation-mcp-tools.js'
import type { BrowserCommandBridge } from '../mcp/browser-command-bridge.js'
import {
  BROWSER_MCP_TOOL_NAMES,
  executeBrowserMcpTool,
  listBrowserMcpTools
} from '../mcp/browser-mcp-tools.js'
import { CONNECTOR_MCP_TOOL_NAMES } from '../mcp/connector-mcp-tools.js'
import { COWOO_MCP_TOOL_NAMES } from '../mcp/cowoo-mcp-contract.js'
import { DISCUSSION_MCP_TOOL_NAMES } from '../mcp/discussion-mcp-tools.js'
import {
  listCowooMcpToolsForCaller,
  type CowooMcpCallerContext
} from '../mcp/cowoo-mcp-tool-executor.js'
import { executeCowooMcpToolAsync } from '../mcp/session-context-mcp-tools.js'
import type { AgentGrowthStore } from '../agents/agent-growth-store.js'
import type { AgentMemoryStore } from '../agents/agent-memory-store.js'
import type { AgentSkillStore } from '../agents/agent-skill-store.js'
import type { ProjectDomainMapStore } from '../agents/project-domain-map-store.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import type { SessionContextService } from '../chat/session-history/session-context-loader.js'
import type { BrowserStore } from '../settings/browser-store.js'
import { withGitMutation } from '../workspace/git-command-runner.js'
import { provisionThreadWorktrees } from '../workspace/thread-worktree-manager.js'
import type { DaemonLogWriter } from './daemon-log.js'
import { readJsonBody } from './daemon-route-helpers.js'

const McpCallerSchema = z.object({
  projectId: z.string().min(1),
  threadId: z.string().min(1),
  agentId: z.string().min(1),
  sourceMessageId: z.string().min(1)
})

const cowooToolNames = new Set<string>([
  ...Object.values(COWOO_MCP_TOOL_NAMES),
  ...Object.values(AUTOMATION_MCP_TOOL_NAMES),
  ...Object.values(CONNECTOR_MCP_TOOL_NAMES),
  ...Object.values(DISCUSSION_MCP_TOOL_NAMES)
])
const browserToolNames = new Set<string>(Object.values(BROWSER_MCP_TOOL_NAMES))

const McpCallBodySchema = z.object({
  invocationId: z.string().min(1).max(200).optional(),
  caller: McpCallerSchema,
  name: z.string().min(1),
  arguments: z.unknown().optional()
})

export function registerMcpRoutes(
  app: Hono,
  deps: {
    readonly db: DatabaseSync
    readonly paths: CowooPaths
    readonly repository: ProjectRepository
    readonly memoryStore: AgentMemoryStore
    readonly growthStore?: AgentGrowthStore
    readonly domainMapStore?: ProjectDomainMapStore
    readonly skillStore?: AgentSkillStore
    readonly onDomainMapUpdated?: (projectId: string) => void
    readonly automationStore?: AutomationStore
    readonly connectorManager?: ConnectorManager
    readonly requestLocalApproval?: (
      params: LocalApprovalRequest
    ) => Promise<'allow_once' | 'allow_always' | 'deny'>
    readonly browserStore?: BrowserStore
    readonly browserBridge?: BrowserCommandBridge
    readonly sessionContextService?: SessionContextService
    readonly log?: DaemonLogWriter
    readonly canUseTurnConversation?: (caller: CowooMcpCallerContext) => boolean
    readonly getActiveTurnOrigin?: CowooMcpExecutorDeps['getActiveTurnOrigin']
    readonly getActiveTurnTrigger?: CowooMcpExecutorDeps['getActiveTurnTrigger']
    readonly listWorkingAgents?: CowooMcpExecutorDeps['listWorkingAgents']
    readonly onPublicDeliveriesCommitted?: (threadId: string) => void
    readonly onDiscussionPeerMessageCommitted?: (threadId: string) => void
    readonly onDiscussionClosedCallback?: (threadId: string) => void
    readonly onAgentPublicMessage?: (threadId: string, waitForHuman: boolean) => void
    readonly onTurnAction?: CowooMcpExecutorDeps['onTurnAction']
    readonly broadcast: (event: DaemonWsEvent) => void
  }
): void {
  const {
    db,
    paths,
    repository,
    memoryStore,
    automationStore,
    browserStore,
    browserBridge,
    sessionContextService,
    broadcast
  } = deps

  app.post('/api/mcp/tools', async (c) => {
    const body = await readJsonBody<{ caller?: unknown }>(c)
    if (!body.ok) return body.response
    const parsed = McpCallerSchema.safeParse(body.data.caller)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    const tools = listCowooMcpToolsForCaller(
      db,
      parsed.data as CowooMcpCallerContext,
      sessionContextService,
      deps.getActiveTurnOrigin?.(parsed.data)
    )
    return c.json({ tools })
  })

  app.post('/api/mcp/call', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = McpCallBodySchema.safeParse(body.data)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    const result = await executeCowooMcpToolAsync(
      {
        db,
        paths,
        memoryStore,
        growthStore: deps.growthStore,
        domainMapStore: deps.domainMapStore,
        skillStore: deps.skillStore,
        onGrowthEventCreated: (event) => {
          broadcast({ kind: 'agent_growth_event_created', event })
        },
        onGrowthEventUpdated: (event) => {
          broadcast({ kind: 'agent_growth_event_updated', event })
        },
        onDomainMapUpdated: deps.onDomainMapUpdated,
        log: deps.log,
        automationStore,
        connectorManager: deps.connectorManager,
        requestConnectorApproval: deps.requestLocalApproval
          ? ({ caller, title, action, detail, options: approvalOptions }) =>
              deps.requestLocalApproval!({
                threadId: caller.threadId,
                messageId: caller.sourceMessageId,
                agentId: caller.agentId,
                title,
                action,
                detail,
                options: approvalOptions
              })
          : undefined,
        onAutomationUpdated: (automation) => {
          broadcast({ kind: 'automation_updated', automation })
        },
        onAutomationDeleted: (automationId) => {
          broadcast({ kind: 'automation_deleted', automationId })
        },
        sessionContextService,
        onSetThreadTitle: (caller, title) => {
          if (repository.getThreadById(caller.threadId)?.projectId !== caller.projectId)
            return false
          const thread = repository.applyThreadTitle(caller.threadId, title, caller.agentId)
          if (thread) {
            broadcast({ kind: 'thread_updated', thread })
            void deps.connectorManager?.onThreadRenamed(thread.id, thread.title)
          }
          return Boolean(thread)
        },
        repository,
        getActiveTurnOrigin: deps.getActiveTurnOrigin,
        getActiveTurnTrigger: deps.getActiveTurnTrigger,
        listWorkingAgents: deps.listWorkingAgents,
        onThreadCreated: (thread) => broadcast({ kind: 'thread_updated', thread }),
        onMessagePublished: (message) => broadcast({ kind: 'message_created', message }),
        onPublicDeliveriesCommitted: deps.onPublicDeliveriesCommitted,
        canUseTurnConversation: deps.canUseTurnConversation,
        onHandoffQueued: (handoff) => {
          broadcast({ kind: 'handoff_updated', handoff })
        },
        onDiscussionStarted: (discussion) => {
          broadcast({ kind: 'discussion_started', discussion })
        },
        onDiscussionUpdated: (discussion) => {
          broadcast({ kind: 'discussion_updated', discussion })
        },
        onDiscussionMessageAdded: (threadId, discussionId, message) => {
          broadcast({ kind: 'discussion_message_added', threadId, discussionId, message })
        },
        onDiscussionClosed: (discussion) => {
          deps.onDiscussionClosedCallback?.(discussion.threadId)
          broadcast({ kind: 'discussion_closed', discussion })
        },
        onDiscussionPeerMessageCommitted: deps.onDiscussionPeerMessageCommitted,
        onAgentPublicMessage: deps.onAgentPublicMessage,
        onTurnAction: deps.onTurnAction,
        onIdentityUpdated: (agentId) => {
          const updatedAgent = repository.getAgentById(agentId)
          if (updatedAgent) {
            broadcast({ kind: 'agent_updated', agent: updatedAgent })
          }
        },
        onCreateAgents: (manager, definitions) => {
          const agents = createManagedAgents(
            db,
            paths,
            memoryStore,
            parsed.data.caller.projectId,
            manager,
            definitions
          )
          for (const agent of agents) broadcast({ kind: 'agent_updated', agent })
          return agents
        },
        onSetupThreadWorktree: async ({ projectId, threadId, repos, branchName }) => {
          const project = repository.getProjectById(projectId)
          return withGitMutation(`thread:${threadId}`, async () => {
            const thread = repository.getThreadById(threadId)
            if (!project || !thread) {
              throw new Error('Project or thread not found for worktree provisioning.')
            }
            const usage = {
              name: 'worktree_setup_finished',
              source: 'agent',
              repository_count: usageRepositoryCount(repos.length)
            } as const
            if (thread.workspaceMode !== 'worktree') {
              broadcast({
                kind: 'usage_event',
                event: { ...usage, outcome: 'failure', failure_kind: 'mode_conflict' }
              })
              throw new Error('Switch the thread to Worktree mode before starting a turn.')
            }
            try {
              const worktrees = await provisionThreadWorktrees(
                paths,
                project,
                thread,
                { repos, branchName },
                deps.log
              )
              const updated = repository.updateThreadWorktrees(thread.id, 'worktree', worktrees)
              if (updated) broadcast({ kind: 'thread_updated', thread: updated })
              broadcast({ kind: 'usage_event', event: { ...usage, outcome: 'success' } })
              return worktrees
            } catch (error) {
              broadcast({
                kind: 'usage_event',
                event: { ...usage, outcome: 'failure', failure_kind: 'setup_failed' }
              })
              throw error
            }
          })
        }
      },
      parsed.data.caller,
      parsed.data.name,
      parsed.data.arguments ?? {},
      parsed.data.invocationId
    )
    if (result.isError) {
      const tool = parsed.data.name
      deps.log?.({
        event: 'mcp_call_failed',
        server: 'cowoo',
        tool: cowooToolNames.has(tool) ? tool : undefined
      })
    }
    return c.json(result)
  })

  app.post('/api/mcp/browser/tools', async (c) => {
    const body = await readJsonBody<{ caller?: unknown }>(c)
    if (!body.ok) return body.response
    const parsed = McpCallerSchema.safeParse(body.data.caller)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    if (
      deps.getActiveTurnOrigin?.(parsed.data)?.senderTrustTier === 'collaborator' ||
      !browserStore?.getSettings().agentMcpEnabled
    ) {
      return c.json({ tools: [] })
    }
    return c.json({ tools: listBrowserMcpTools() })
  })

  app.post('/api/mcp/browser/call', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = McpCallBodySchema.safeParse(body.data)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    if (
      deps.getActiveTurnOrigin?.(parsed.data.caller)?.senderTrustTier === 'collaborator' ||
      !browserStore ||
      !browserBridge
    ) {
      return c.json({
        isError: true,
        content: [{ type: 'text', text: 'Cowoo browser MCP is not configured.' }]
      })
    }
    const result = await executeBrowserMcpTool(
      {
        browserStore,
        dispatchCommand: (command) => browserBridge.dispatch(command, parsed.data.caller),
        requestBrowseApproval: (caller, url) =>
          deps.requestLocalApproval
            ? deps.requestLocalApproval({
                threadId: caller.threadId,
                messageId: caller.sourceMessageId,
                agentId: caller.agentId,
                title: 'Allow browser navigation',
                action: 'browser_open',
                detail: url
              })
            : Promise.resolve('deny')
      },
      parsed.data.caller,
      parsed.data.name,
      parsed.data.arguments ?? {}
    )
    if (result.isError) {
      const tool = parsed.data.name
      deps.log?.({
        event: 'mcp_call_failed',
        server: 'browser',
        tool: browserToolNames.has(tool) ? tool : undefined
      })
    }
    return c.json(result)
  })
}
