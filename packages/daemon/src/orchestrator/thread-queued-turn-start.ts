import type { Message, MessageOrigin, Project, Thread } from '@cowoo/shared'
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
    recipientAgentIds?: readonly string[],
    origin?: MessageOrigin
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
  if (!item.alreadyRecordedUserMessage) {
    host.recordUserMessage(
      thread.id,
      agent.id,
      item.content,
      attachments,
      now,
      item.diffReferences ?? [],
      [],
      item.origin
    )
  }
  const learnFocus = extractLearnCommand(
    item.content,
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
    reasoning: item.reasoning,
    images,
    fileAttachments,
    diffReferences: item.diffReferences,
    connectorContextHint: item.connectorContextHint
  })
}
