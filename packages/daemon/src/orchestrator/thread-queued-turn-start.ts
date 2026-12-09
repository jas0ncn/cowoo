import {
  displayStructuredAgentMentions,
  type Message,
  type Project,
  type Thread
} from '@cowoo/shared'
import { buildLearnPrompt, extractLearnCommand } from '../prompts/learn-prompt.js'
import { resolveTurnAttachments } from '../workspace/thread-attachments.js'
import type { ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'
import type { ThreadTurnRequest } from './thread-turn-input.js'
import type { InternalQueuedTurn } from './thread-turn-queue.js'

export type QueuedTurnStartHost = {
  readonly deps: ThreadTurnRunnerDeps
  resolveThreadAndProject(threadId: string): { thread: Thread; project: Project }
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
}

export function startQueuedTurn(host: QueuedTurnStartHost, item: InternalQueuedTurn): void {
  const { thread, project } = host.resolveThreadAndProject(item.threadId)
  const teammates = host.deps.repository.listProjectAgents(project.id)
  const agent = teammates.find((a) => a.id === item.targetAgentId)
  if (!agent) return
  const now = Date.now()
  const attachments = item.attachments ?? []
  let triggerMessageId = item.triggerMessageId
  if (!item.alreadyRecordedUserMessage) {
    triggerMessageId = host.recordUserMessage(
      thread.id,
      agent.id,
      item.content,
      attachments,
      now,
      item.diffReferences ?? []
    ).id
  }
  const learnFocus = extractLearnCommand(
    displayStructuredAgentMentions(item.content),
    teammates.map((a) => a.name)
  )
  const { images, fileAttachments } = resolveTurnAttachments(
    host.deps.paths,
    thread.id,
    attachments
  )
  host.startStreamingAgentMessage({
    project,
    thread,
    teammates,
    agent,
    prompt: learnFocus ? buildLearnPrompt(agent.name, learnFocus) : item.content,
    createdAt: now + 1,
    triggerMessageId,
    otherMentionedAgents: item.otherMentionedAgents,
    appendThreadTitlePrompt: item.appendThreadTitlePrompt,
    reasoning: item.reasoning,
    images,
    fileAttachments,
    diffReferences: item.diffReferences
  })
}
