import {
  displayStructuredAgentMentions,
  resolveThreadAgent,
  type Message,
  type Project,
  type QueuedTurnItem,
  type SendMessageInput,
  type Thread
} from '@cowoo/shared'
import { hasUserMessagesInThread } from '../db/thread-title.js'
import { buildLearnPrompt, extractLearnCommand } from '../prompts/learn-prompt.js'
import { resolveTurnAttachments } from '../workspace/thread-attachments.js'
import type { ActiveTurnRecord } from './agent-turn-executor.js'
import { resolveHumanMessageRecipients } from './agent-message-recipients.js'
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
    recipientAgentIds?: readonly string[]
  ): Message
  startStreamingAgentMessage(
    request: Omit<ThreadTurnRequest, 'agentMessage'> & { readonly createdAt: number }
  ): Message
  broadcastQueue(threadId: string): void
}

export function sendUserMessage(
  host: SendUserMessageHost,
  input: SendMessageInput & { threadId: string }
): {
  readonly userMessage: Message | null
  readonly agentMessage: Message | null
  readonly agentMessages: Message[]
  readonly queuedItems: QueuedTurnItem[]
} {
  const { thread, project } = host.resolveThreadAndProject(input.threadId)
  const teammates = host.deps.repository.listProjectAgents(project.id)
  const mentions = thread.directAgentId
    ? []
    : resolveHumanMessageRecipients(input.content, teammates)
  const agent = thread.directAgentId
    ? teammates.find((item) => item.id === thread.directAgentId)
    : mentions[0]
  if (!agent) throw new Error('Select an available agent with @ before sending.')

  const otherMentionedAgents =
    mentions.length > 1 ? mentions.slice(1).map(({ name }) => name) : undefined
  const reasoning = resolveMessageReasoning(
    host.deps,
    [resolveThreadAgent(agent, thread)],
    input
  ).get(agent.id)
  const attachments = input.attachments ?? []
  const diffReferences = input.diffReferences ?? []
  const busy = host.findActiveAgentTurn(thread.id, agent.id)
  const isFirstUserMessage = !hasUserMessagesInThread(host.deps.db, thread.id)
  const now = Date.now()
  const userMessage = host.recordUserMessage(
    thread.id,
    agent.id,
    input.content,
    attachments,
    now,
    diffReferences
  )
  const touchedThread = host.deps.repository.touchThreadUserMessage(thread.id, now)
  if (touchedThread) host.deps.broadcast({ kind: 'thread_updated', thread: touchedThread })

  if (busy) {
    const item = host.turnQueue.enqueue({
      threadId: thread.id,
      targetAgentId: agent.id,
      content: input.content,
      reasoning,
      attachments,
      diffReferences,
      alreadyRecordedUserMessage: true,
      triggerMessageId: userMessage.id,
      otherMentionedAgents,
      appendThreadTitlePrompt: isFirstUserMessage
    })
    host.broadcastQueue(thread.id)
    return { userMessage, agentMessage: null, agentMessages: [], queuedItems: [item] }
  }

  const { images, fileAttachments } = resolveTurnAttachments(
    host.deps.paths,
    thread.id,
    attachments
  )
  const learnFocus = extractLearnCommand(
    displayStructuredAgentMentions(input.content),
    teammates.map(({ name }) => name)
  )
  const agentMessage = host.startStreamingAgentMessage({
    project,
    thread,
    teammates,
    agent,
    prompt: learnFocus ? buildLearnPrompt(agent.name, learnFocus) : input.content,
    appendThreadTitlePrompt: isFirstUserMessage,
    triggerMessageId: userMessage.id,
    otherMentionedAgents,
    createdAt: now + 1,
    reasoning,
    images,
    fileAttachments,
    diffReferences
  })
  return { userMessage, agentMessage, agentMessages: [agentMessage], queuedItems: [] }
}
