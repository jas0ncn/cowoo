import type {
  Message,
  MessageOrigin,
  Project,
  QueuedTurnItem,
  SendMessageInput,
  Thread
} from '@cowoo/shared'
import { hasUserMessagesInThread } from '../db/thread-title.js'
import { buildLearnPrompt, extractLearnCommand } from '../prompts/learn-prompt.js'
import { resolveTurnAttachments } from '../workspace/thread-attachments.js'
import type { ActiveTurnRecord } from './agent-turn-executor.js'
import { resolveMessageRecipients } from './thread-message-recipient.js'
import { resolveMessageReasoning, type ThreadTurnRequest } from './thread-turn-input.js'
import type { ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'
import type { ThreadTurnQueue } from './thread-turn-queue.js'

export type SendUserMessageHost = {
  readonly deps: ThreadTurnRunnerDeps
  readonly turnQueue: ThreadTurnQueue
  resolveThreadAndProject(threadId: string): { thread: Thread; project: Project }
  findActiveAgentTurn(threadId: string, agentId: string): ActiveTurnRecord | null
  recordUserMessage(
    threadId: string,
    targetAgentId: string,
    content: string,
    attachments?: Message['attachments'],
    now?: number,
    diffReferences?: Message['diffReferences'],
    recipientAgentIds?: readonly string[],
    origin?: MessageOrigin
  ): Message
  startStreamingAgentMessage(
    request: Omit<ThreadTurnRequest, 'agentMessage'> & { readonly createdAt: number }
  ): Message
  broadcastQueue(threadId: string): void
}

export function sendUserMessage(
  host: SendUserMessageHost,
  input: SendMessageInput & {
    readonly threadId: string
    readonly origin?: MessageOrigin
    readonly connectorContextHintByAgentId?: ReadonlyMap<string, string>
  }
): {
  readonly userMessage: Message | null
  readonly agentMessage: Message | null
  readonly agentMessages: Message[]
  readonly queuedItems: QueuedTurnItem[]
} {
  const { thread, project } = host.resolveThreadAndProject(input.threadId)
  const teammates = host.deps.repository.listProjectAgents(project.id)
  const recipients = resolveMessageRecipients(
    thread,
    teammates,
    input.targetAgentId,
    input.targetAgentIds
  )

  const reasoningByAgent = resolveMessageReasoning(host.deps, recipients, input)
  const attachments = input.attachments ?? []
  const diffReferences = input.diffReferences ?? []
  const idleTargets = recipients.filter((a) => !host.findActiveAgentTurn(thread.id, a.id))
  const busyTargets = recipients.filter((a) => Boolean(host.findActiveAgentTurn(thread.id, a.id)))
  const isFirstUserMessage = !hasUserMessagesInThread(host.deps.db, thread.id)
  const now = Date.now()
  const touchedThread = host.deps.repository.touchThreadUserMessage(thread.id, now)
  if (touchedThread) host.deps.broadcast({ kind: 'thread_updated', thread: touchedThread })
  const userMessage = idleTargets.length
    ? host.recordUserMessage(
        thread.id,
        idleTargets[0]!.id,
        input.content,
        attachments,
        now,
        diffReferences,
        recipients.map((agent) => agent.id),
        input.origin
      )
    : null

  const { images, fileAttachments } = resolveTurnAttachments(
    host.deps.paths,
    thread.id,
    attachments
  )
  const learnFocus = extractLearnCommand(
    input.content,
    teammates.map((agent) => agent.name)
  )
  const agentMessages = idleTargets.map((agent, idx) =>
    host.startStreamingAgentMessage({
      project,
      thread,
      teammates,
      agent,
      prompt: learnFocus ? buildLearnPrompt(agent.name, learnFocus) : input.content,
      appendThreadTitlePrompt: isFirstUserMessage && idx === 0,
      otherMentionedAgents:
        recipients.length > 1
          ? recipients.filter((r) => r.id !== agent.id).map((r) => r.name)
          : undefined,
      createdAt: now + 1 + idx,
      reasoning: reasoningByAgent.get(agent.id),
      images,
      fileAttachments,
      diffReferences,
      connectorContextHint: input.connectorContextHintByAgentId?.get(agent.id)
    })
  )

  const queuedItems = busyTargets.map((agent) =>
    host.turnQueue.enqueue({
      threadId: thread.id,
      targetAgentId: agent.id,
      content: input.content,
      reasoning: reasoningByAgent.get(agent.id),
      attachments,
      diffReferences,
      origin: input.origin,
      connectorContextHint: input.connectorContextHintByAgentId?.get(agent.id),
      alreadyRecordedUserMessage: Boolean(userMessage)
    })
  )
  if (queuedItems.length > 0) host.broadcastQueue(thread.id)
  return { userMessage, agentMessage: agentMessages[0] ?? null, agentMessages, queuedItems }
}
