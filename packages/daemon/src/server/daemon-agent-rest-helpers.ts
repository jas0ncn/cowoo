import type { DaemonWsEvent } from '@cowoo/shared'
import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { DatabaseSync } from 'node:sqlite'
import type { ThreadArtifactService } from '../workspace/artifacts/thread-artifact-service.js'
import type { AgentGrowthStore } from '../agents/agent-growth-store.js'
import type { AgentMemoryStore } from '../agents/agent-memory-store.js'
import type { AgentSkillStore } from '../agents/agent-skill-store.js'
import type { ProjectDomainMapStore } from '../agents/project-domain-map-store.js'
import { createManagedAgents } from '../agents/project-agent-store.js'
import type { AutomationStore } from '../automations/automation-store.js'
import type { SessionContextService } from '../chat/session-history/session-context-loader.js'
import type { ConnectorManager } from '../connectors/connector-manager.js'
import type { LocalApprovalRequest } from '../coordinator/turns/pending-interaction-registry.js'
import type { ProjectRepository } from '../db/project-repository.js'
import type { BrowserCommandBridge } from '../mcp/browser-command-bridge.js'
import type {
  CowooMcpCallerContext,
  CowooMcpExecutorDeps,
  CowooMcpToolResult
} from '../mcp/cowoo-mcp-tool-executor.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import type { BrowserStore } from '../settings/browser-store.js'
import type { DaemonLogWriter } from './daemon-log.js'

export interface DaemonAgentRestDeps {
  readonly db: DatabaseSync
  readonly paths: CowooPaths
  readonly repository: ProjectRepository
  readonly artifactService?: ThreadArtifactService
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
  readonly onProjectPublication?: CowooMcpExecutorDeps['onMessagePublished']
  readonly onPublicDeliveriesCommitted?: (threadId: string) => void
  readonly onDiscussionPeerMessageCommitted?: (threadId: string) => void
  readonly onDiscussionClosedCallback?: (threadId: string) => void
  readonly onAgentPublicMessage?: (threadId: string, waitForHuman: boolean) => void
  readonly onTurnAction?: CowooMcpExecutorDeps['onTurnAction']
  readonly broadcast: (event: DaemonWsEvent) => void
}

export function buildExecutorDeps(deps: DaemonAgentRestDeps): CowooMcpExecutorDeps {
  const { db, paths, repository, memoryStore, broadcast } = deps
  return {
    db,
    paths,
    memoryStore,
    growthStore: deps.growthStore,
    domainMapStore: deps.domainMapStore,
    skillStore: deps.skillStore,
    onGrowthEventCreated: (event) => broadcast({ kind: 'agent_growth_event_created', event }),
    onGrowthEventUpdated: (event) => broadcast({ kind: 'agent_growth_event_updated', event }),
    onDomainMapUpdated: deps.onDomainMapUpdated,
    log: deps.log,
    automationStore: deps.automationStore,
    connectorManager: deps.connectorManager,
    requestConnectorApproval: deps.requestLocalApproval
      ? ({ caller, title, action, detail, options }) =>
          deps.requestLocalApproval!({
            threadId: caller.threadId,
            messageId: caller.sourceMessageId,
            agentId: caller.agentId,
            title,
            action,
            detail,
            options
          })
      : undefined,
    onAutomationUpdated: (automation) => broadcast({ kind: 'automation_updated', automation }),
    onAutomationDeleted: (automationId) => broadcast({ kind: 'automation_deleted', automationId }),
    sessionContextService: deps.sessionContextService,
    repository,
    artifactService: deps.artifactService,
    getActiveTurnOrigin: deps.getActiveTurnOrigin,
    getActiveTurnTrigger: deps.getActiveTurnTrigger,
    listWorkingAgents: deps.listWorkingAgents,
    onThreadCreated: (thread) => broadcast({ kind: 'thread_updated', thread }),
    onMessagePublished: (message) => {
      broadcast({ kind: 'message_created', message })
      deps.onProjectPublication?.(message)
    },
    onPublicDeliveriesCommitted: deps.onPublicDeliveriesCommitted,
    canUseTurnConversation: deps.canUseTurnConversation,
    onHandoffQueued: (handoff) => broadcast({ kind: 'handoff_updated', handoff }),
    onDiscussionStarted: (discussion) => broadcast({ kind: 'discussion_started', discussion }),
    onDiscussionUpdated: (discussion) => broadcast({ kind: 'discussion_updated', discussion }),
    onDiscussionMessageAdded: (threadId, discussionId, message) =>
      broadcast({ kind: 'discussion_message_added', threadId, discussionId, message }),
    onDiscussionClosed: (discussion) => {
      deps.onDiscussionClosedCallback?.(discussion.threadId)
      broadcast({ kind: 'discussion_closed', discussion })
    },
    onDiscussionPeerMessageCommitted: deps.onDiscussionPeerMessageCommitted,
    onAgentPublicMessage: deps.onAgentPublicMessage,
    onTurnAction: deps.onTurnAction,
    onIdentityUpdated: (agentId) => {
      const updatedAgent = repository.getAgentById(agentId)
      if (updatedAgent) broadcast({ kind: 'agent_updated', agent: updatedAgent })
    },
    onCreateAgents: (manager, definitions) => {
      const agents = createManagedAgents(
        db,
        paths,
        memoryStore,
        manager.projectId ?? '',
        manager,
        definitions
      )
      for (const agent of agents) broadcast({ kind: 'agent_updated', agent })
      return agents
    }
  }
}

export function requireAgentTurnCaller(
  c: Context
):
  | { readonly ok: true; readonly caller: CowooMcpCallerContext }
  | { readonly ok: false; readonly response: Response } {
  const principal = c.get('principal')
  if (principal?.kind === 'agent_turn') {
    return { ok: true, caller: principal.grant.caller }
  }
  return {
    ok: false,
    response: c.json({ error: 'This endpoint requires an active agent turn token.' }, 403)
  }
}

function classifyToolErrorStatus(message: string): 400 | 403 | 404 | 409 {
  const lower = message.toLowerCase()
  if (lower.includes('archived')) {
    return 409
  }
  if (
    lower.includes('only the current project') ||
    lower.includes('unavailable to this agent') ||
    lower.includes('unavailable in this feishu') ||
    lower.includes('denied by user') ||
    lower.includes('restricted') ||
    lower.includes('not permitted') ||
    lower.includes('requires an active') ||
    lower.includes('cannot be initiated from a remote')
  ) {
    return 403
  }
  if (lower.includes('not found') || lower.includes('no matching')) {
    return 404
  }
  return 400
}

export function toolResultToJsonResponse(
  c: Context,
  result: CowooMcpToolResult,
  successStatus: ContentfulStatusCode = 200
): Response {
  const text = result.content.map((item) => item.text).join('\n')
  if (result.isError) {
    return c.json({ error: text }, classifyToolErrorStatus(text))
  }
  try {
    return c.json(JSON.parse(text), successStatus)
  } catch {
    return c.json({ text }, successStatus)
  }
}

export function parsePositiveIntQuery(raw: string | undefined): number | undefined {
  if (!raw) return undefined
  const value = Number(raw)
  return Number.isInteger(value) && value > 0 ? value : undefined
}
