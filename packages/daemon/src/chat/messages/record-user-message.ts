import {
  resolveThreadAgent,
  type Agent,
  type DaemonWsEvent,
  type SendMessageInput,
  type Thread
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../../db/project-repository.js'
import type { EngineSettingsStore } from '../../settings/engine-settings-store.js'
import { hasUserMessagesInThread } from '../threads/thread-title.js'
import { resolveHumanMessageRecipients } from './agent-message-recipients.js'
import { createUserMessage, insertMessageRow } from './thread-message-store.js'
import { resolveMessageReasoning } from './message-reasoning.js'

interface MessageRecordingDeps {
  readonly db: DatabaseSync
  readonly repository: ProjectRepository
  readonly engineSettingsStore?: EngineSettingsStore
  readonly broadcast: (event: DaemonWsEvent) => void
}

export function publishUserMessage(
  deps: MessageRecordingDeps,
  input: Pick<SendMessageInput, 'targetAgentId' | 'content' | 'attachments' | 'diffReferences'> & {
    threadId: string
  },
  messageId?: string
) {
  const appendThreadTitlePrompt = !hasUserMessagesInThread(deps.db, input.threadId)
  const userMessage = createUserMessage(
    input.threadId,
    input.targetAgentId,
    input.content,
    Date.now(),
    input.attachments,
    input.diffReferences
  )
  if (messageId) userMessage.id = messageId
  insertMessageRow(deps.db, userMessage)
  deps.broadcast({ kind: 'message_created', message: userMessage })

  const touched = deps.repository.touchThreadUserMessage(input.threadId, userMessage.createdAt)
  if (touched) deps.broadcast({ kind: 'thread_updated', thread: touched })
  return { userMessage, appendThreadTitlePrompt, triggerMessageId: userMessage.id }
}

export function prepareUserMessage(
  deps: Pick<MessageRecordingDeps, 'engineSettingsStore'>,
  thread: Thread,
  teammates: readonly Agent[],
  input: SendMessageInput
) {
  const mentions = thread.directAgentId
    ? []
    : resolveHumanMessageRecipients(input.content, teammates)
  const agent = thread.directAgentId
    ? teammates.find((item) => item.id === thread.directAgentId)
    : mentions[0]
  if (!agent) throw new Error('Select an available agent with @ before sending.')

  const reasoning = resolveMessageReasoning(
    deps.engineSettingsStore,
    [resolveThreadAgent(agent, thread)],
    input
  ).get(agent.id)
  return {
    agent,
    turn: {
      threadId: thread.id,
      targetAgentId: agent.id,
      content: input.content,
      reasoning,
      attachments: input.attachments ?? [],
      diffReferences: input.diffReferences ?? [],
      otherMentionedAgents:
        mentions.length > 1 ? mentions.slice(1).map(({ name }) => name) : undefined
    }
  }
}
