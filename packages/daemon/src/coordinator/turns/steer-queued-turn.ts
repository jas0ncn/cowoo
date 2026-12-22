import { resolve } from 'node:path'
import { rowToMessage, type MessageRow } from '../../db/row-mappers.js'
import type {
  AgentEngineAdapter,
  AgentTurnImageAttachment,
  SteerTurnResult
} from '@cowoo/agent-engine'
import type { TransportKind } from '@cowoo/shared'
import { resolveThreadAgent } from '@cowoo/shared'
import {
  currentAgentPermission,
  currentAgentTurnModel
} from '../../agents/agent-engine-preferences.js'
import { publishUserMessage } from '../../chat/messages/record-user-message.js'
import { hasUserMessagesInThread } from '../../chat/threads/thread-title.js'
import { recordSteeredMessage, type ActiveTurnRecord } from './active-agent-turns.js'
import { prepareUserTurn } from './prepare-user-turn.js'
import { buildThreadTurnPrompt, enrichTurnInputWithSessionContext } from './thread-turn-input.js'
import type { InternalQueuedTurn, ThreadTurnQueue } from './thread-turn-queue.js'
import type { ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'

export async function steerActiveTurn(
  deps: ThreadTurnRunnerDeps,
  adapter: AgentEngineAdapter,
  active: ActiveTurnRecord,
  input: {
    readonly prompt: string
    readonly guidance?: string
    readonly images?: readonly AgentTurnImageAttachment[]
  }
): Promise<SteerTurnResult> {
  const turnInput = active.input
  if (!adapter.steerTurn || !turnInput?.turnKey) return 'rejected'
  const thread = deps.repository.getThreadById(active.threadId)
  const project = thread && deps.repository.getProjectById(thread.projectId)
  if (!thread || !project) return 'rejected'
  const teammates = deps.repository.listProjectAgents(project.id)
  const agent = teammates.find(({ id }) => id === active.agentId)
  if (!agent || agent.transport !== active.transport || agent.engine !== turnInput.engine)
    return 'rejected'
  const effectiveAgent = resolveThreadAgent(agent, thread)
  if (currentAgentPermission(deps, effectiveAgent) !== turnInput.permissionMode) return 'rejected'
  if (active.controller.signal.aborted || active.snapshot.status !== 'streaming') return 'rejected'
  try {
    return await adapter.steerTurn(
      turnInput.turnKey,
      (input.guidance ?? '') + input.prompt,
      turnInput.cwd,
      input.images
    )
  } catch {
    return 'uncertain'
  }
}

export function settleUserDelivery(
  deps: ThreadTurnRunnerDeps,
  id: string,
  status: 'cancelled' | 'uncertain' | null
) {
  const row = deps.db
    .prepare(
      "UPDATE messages SET steer_status = ? WHERE id = ? AND steer_status = 'pending' RETURNING *"
    )
    .get(status, id) as MessageRow | undefined
  if (row) deps.broadcast({ kind: 'message_updated', message: rowToMessage(row) })
}

async function deliverNativeSteer(
  deps: ThreadTurnRunnerDeps,
  adapter: AgentEngineAdapter,
  item: InternalQueuedTurn,
  active: ActiveTurnRecord
): Promise<SteerTurnResult> {
  const input = active.input
  if (!adapter.steerTurn || !input?.turnKey) return 'rejected'

  const thread = deps.repository.getThreadById(item.threadId)
  const project = thread && deps.repository.getProjectById(thread.projectId)
  if (!thread || !project) return 'rejected'
  if (!thread.directAgentId && !hasUserMessagesInThread(deps.db, item.threadId)) return 'rejected'
  const teammates = deps.repository.listProjectAgents(project.id)
  const agent = teammates.find(({ id }) => id === item.targetAgentId)
  if (!agent || agent.transport !== active.transport || agent.engine !== input.engine)
    return 'rejected'
  const effectiveAgent = resolveThreadAgent(agent, thread)
  if (currentAgentPermission(deps, effectiveAgent) !== input.permissionMode) return 'rejected'
  if (item.reasoning) {
    const { model, effort } = currentAgentTurnModel(deps, effectiveAgent, item.reasoning)
    if (model !== input.model || effort !== input.effort) return 'rejected'
  }

  const params = prepareUserTurn(
    deps.paths,
    { project, thread, teammates, agent },
    item,
    Date.now()
  )
  if (
    active.transport === 'claude-sdk' &&
    params.fileAttachments.length &&
    !input.readonlyAttachmentDir
  )
    return 'rejected'
  if (active.transport === 'claude-sdk' && params.folderAttachments.length > 0) {
    const allowedDirs = new Set(
      [...(input.workspaceMountPaths ?? []), ...(input.attachedFolderPaths ?? [])].map((dir) =>
        resolve(dir)
      )
    )
    if (params.folderAttachments.some((folder) => !allowedDirs.has(resolve(folder.path)))) {
      return 'rejected'
    }
  }
  const prompt = await buildThreadTurnPrompt(deps, params)
  const enriched = await enrichTurnInputWithSessionContext(deps, thread.id, params.prompt, {
    ...input,
    prompt
  })
  if (active.controller.signal.aborted || active.snapshot.status !== 'streaming') return 'rejected'
  const guidance = `Incoming user message (reply_to: ${item.id}). Apply corrections and additional context to the relevant task without a separate acknowledgment. Answer independent requests or progress questions separately with send_message using this reply_to ID. Continue any outstanding work unless the user cancels or replaces it.\n\n`
  return steerActiveTurn(deps, adapter, active, {
    prompt: enriched.prompt,
    guidance,
    images: params.images
  })
}

export async function steerQueuedTurn(context: {
  threadId: string
  queueId: string
  deps: ThreadTurnRunnerDeps
  queue: ThreadTurnQueue
  adapters: Record<TransportKind, AgentEngineAdapter>
  findActiveTurn: (agentId: string) => ActiveTurnRecord | null
  startQueuedTurn: (item: InternalQueuedTurn) => void
  onQueueChanged: () => void
}): Promise<{ steered: boolean }> {
  const {
    threadId,
    queueId,
    deps,
    queue,
    adapters,
    findActiveTurn,
    startQueuedTurn,
    onQueueChanged
  } = context
  const item = queue.get(threadId, queueId)
  if (!item) throw new Error(`Queued message not found: ${queueId}`)

  const active = findActiveTurn(item.targetAgentId)
  if (!active) {
    queue.remove(threadId, queueId)
    onQueueChanged()
    startQueuedTurn(item)
    return { steered: true }
  }
  if (active.steering) throw new Error('A steering request is already in progress for this agent.')
  const completion = Promise.withResolvers<void>()
  active.steering = { queueId: item.id, done: completion.promise }
  try {
    const delivery = await deliverNativeSteer(deps, adapters[active.transport], item, active)
    if (delivery !== 'rejected') {
      if (queue.remove(threadId, queueId)) {
        onQueueChanged()
        if (item.published)
          settleUserDelivery(deps, queueId, delivery === 'accepted' ? null : 'uncertain')
        else publishUserMessage(deps, item, queueId)
        if (delivery === 'accepted') {
          const snapshot = recordSteeredMessage(active, queueId)
          deps.broadcast({ kind: 'message_updated', message: snapshot })
        }
      }
      return { steered: delivery === 'accepted' }
    }
    if (item.published) return { steered: false }
    if (!active.controller.signal.aborted) {
      queue.promoteToFrontForAgent(item.threadId, item.id)
      active.steered = true
      active.controller.abort(new Error('Steered by user'))
    }
    return { steered: true }
  } finally {
    active.steering = undefined
    completion.resolve()
  }
}
