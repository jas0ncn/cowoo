import {
  displayStructuredAgentMentions,
  type Agent,
  type Project,
  type Thread
} from '@cowoo/shared'
import { buildLearnPrompt, extractLearnCommand } from '../../agents/learn-prompt.js'
import type { CowooPaths } from '../../paths/cowoo-paths.js'
import { resolveTurnAttachments } from '../../workspace/thread-attachments.js'
import type { EnqueueTurnInput } from './thread-turn-queue.js'

export function prepareUserTurn(
  paths: CowooPaths,
  context: { project: Project; thread: Thread; agent: Agent; teammates: readonly Agent[] },
  item: EnqueueTurnInput & { triggerMessageId?: string; appendThreadTitlePrompt?: boolean },
  createdAt: number
) {
  const learnFocus = extractLearnCommand(
    displayStructuredAgentMentions(item.content),
    context.teammates.map(({ name }) => name)
  )
  const { images, fileAttachments } = resolveTurnAttachments(
    paths,
    item.threadId,
    item.attachments ?? []
  )

  return {
    ...context,
    prompt: learnFocus ? buildLearnPrompt(context.agent.name, learnFocus) : item.content,
    createdAt,
    triggerMessageId: item.triggerMessageId,
    otherMentionedAgents: item.otherMentionedAgents,
    appendThreadTitlePrompt: item.appendThreadTitlePrompt,
    connectorContextHint: item.connectorContextHint,
    reasoning: item.reasoning,
    images,
    fileAttachments,
    diffReferences: item.diffReferences
  }
}
