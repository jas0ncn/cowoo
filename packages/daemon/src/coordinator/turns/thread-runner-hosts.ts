import type { Agent, Message, Project, Thread, ThreadStatus } from '@cowoo/shared'
import type { ActiveAgentTurns } from './active-agent-turns.js'
import type {
  CowooMcpCallerContext,
  CowooMcpTurnAction
} from '../../mcp/cowoo-mcp-tool-executor.js'
import type { DiscussionCoordinatorHost } from '../discussions/discussion-coordinator.js'
import type { HandoffCoordinatorHost } from '../handoffs/thread-handoff-coordinator.js'
import type { PendingInteractionRegistry } from './pending-interaction-registry.js'
import type { ThreadTurnRequest } from './thread-turn-input.js'
import type { ThreadTurnRunner, ThreadTurnRunnerDeps } from './thread-turn-runner.js'

export function resolveThreadAndProjectFromRepo(
  deps: Pick<ThreadTurnRunnerDeps, 'repository'>,
  threadId: string
): { thread: Thread; project: Project } {
  const thread = deps.repository.getThreadById(threadId)
  if (!thread) throw new Error(`Thread not found: ${threadId}`)
  const project = deps.repository.getProjectById(thread.projectId)
  if (!project) throw new Error(`Project not found: ${thread.projectId}`)
  return { thread, project }
}

export function buildRunnerHosts(input: {
  readonly deps: ThreadTurnRunnerDeps
  readonly activeTurns: ActiveAgentTurns
  readonly interactionRegistry: PendingInteractionRegistry
  readonly hasActiveTurnsInThread: (threadId: string) => boolean
  readonly setThreadStatus: (threadId: string, status: ThreadStatus) => void
  readonly startAgentTurn: (
    request: Omit<ThreadTurnRequest, 'agentMessage'> & { readonly createdAt: number }
  ) => Message
  readonly abortThread: (threadId: string) => boolean
}): {
  readonly discussionHost: DiscussionCoordinatorHost
  readonly handoffHost: HandoffCoordinatorHost
} {
  const shared = {
    db: input.deps.db,
    repository: input.deps.repository,
    broadcast: input.deps.broadcast,
    log: input.deps.log,
    resolveThreadAndProject: (threadId: string) =>
      resolveThreadAndProjectFromRepo(input.deps, threadId),
    hasActiveTurnsInThread: input.hasActiveTurnsInThread,
    isAgentBusy: (threadId: string, agentId: string) =>
      Boolean(input.activeTurns.findForAgent(threadId, agentId)),
    startAgentTurn: (params: {
      readonly project: Project
      readonly thread: Thread
      readonly teammates: readonly Agent[]
      readonly agent: Agent
      readonly prompt: string
      readonly createdAt: number
      readonly triggerMessageId?: string
      readonly relayId?: string
    }) => input.startAgentTurn(params)
  }

  return {
    discussionHost: {
      ...shared,
      hasPendingInteractions: (threadId) =>
        input.interactionRegistry.listForThread(threadId).length > 0,
      abortThread: input.abortThread
    },
    handoffHost: {
      ...shared,
      setThreadStatus: input.setThreadStatus
    }
  }
}

export function buildMcpTurnHooks(turnRunner: ThreadTurnRunner) {
  return {
    getActiveTurnOrigin: (caller: { threadId: string; agentId: string; sourceMessageId: string }) =>
      turnRunner.getActiveTurn(caller.threadId, caller.agentId, caller.sourceMessageId)?.origin,
    getActiveTurnTrigger: (caller: {
      threadId: string
      agentId: string
      sourceMessageId: string
    }) =>
      turnRunner.getActiveTurn(caller.threadId, caller.agentId, caller.sourceMessageId)
        ?.triggerMessageId,
    listWorkingAgents: (caller: { threadId: string; agentId: string }) =>
      turnRunner.listWorkingAgents(caller.threadId, caller.agentId),
    canUseTurnConversation: (caller: {
      threadId: string
      agentId: string
      sourceMessageId: string
    }) =>
      turnRunner.canUseTurnConversation(caller.threadId, caller.agentId, caller.sourceMessageId),
    onPublicDeliveriesCommitted: (threadId: string) => {
      setImmediate(() => turnRunner.dispatchPublishedMessages(threadId))
    },
    onDiscussionPeerMessageCommitted: (threadId: string) => {
      setImmediate(() => turnRunner.dispatchDiscussionMessages(threadId))
    },
    onDiscussionClosedCallback: (threadId: string) => {
      turnRunner.discussionCoordinator.cancelHeartbeat(threadId)
    },
    onAgentPublicMessage: (threadId: string, waitForHuman: boolean) => {
      turnRunner.discussionCoordinator.onAgentPublicMessage(threadId, waitForHuman)
    },
    onTurnAction: (caller: CowooMcpCallerContext, action: CowooMcpTurnAction) => {
      turnRunner.recordTurnAction(caller, action)
    }
  }
}
