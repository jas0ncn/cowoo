import { validateMessageQuote } from './validate-message-quote.js'
import { realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  resolveThreadAgent,
  workspaceMentions,
  type Agent,
  type DaemonWsEvent,
  type Message,
  type MessageOrigin,
  type SendMessageInput,
  type Thread
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { AgentGrowthStore } from '../../agents/agent-growth-store.js'
import type { DistillationCoordinator } from '../../agents/distillation-coordinator.js'
import type { ProjectRepository } from '../../db/project-repository.js'
import { rowToMessage, type MessageRow } from '../../db/row-mappers.js'
import type { EngineSettingsStore } from '../../settings/engine-settings-store.js'
import { hasUserMessagesInThread } from '../threads/thread-title.js'
import { resolveHumanMessageRecipients } from './agent-message-recipients.js'
import { createUserMessage, insertMessageRow } from './thread-message-store.js'
import { resolveMessageReasoning } from './message-reasoning.js'

interface MessageRecordingDeps {
  readonly db: DatabaseSync
  readonly repository: ProjectRepository
  readonly engineSettingsStore?: EngineSettingsStore
  readonly growthStore?: AgentGrowthStore
  readonly distillationCoordinator?: DistillationCoordinator
  readonly broadcast: (event: DaemonWsEvent) => void
}

function isContainedOrEqual(parentDir: string, targetPath: string): boolean {
  const rel = relative(parentDir, targetPath)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel) && !rel.split(sep).includes('..'))
}

async function recordMentionedLocalSkills(
  growthStore: AgentGrowthStore,
  message: Message
): Promise<void> {
  const seenPaths = new Set<string>()
  const userSkillRoots = ['.agents', '.claude', '.codex'].map((provider) =>
    resolve(join(homedir(), provider))
  )

  for (const entry of workspaceMentions(message.content)) {
    if (entry.mention.kind !== 'skill') continue
    if (seenPaths.has(entry.mention.path)) continue
    seenPaths.add(entry.mention.path)

    const canonicalPath = await realpath(entry.mention.path).catch(() =>
      resolve(entry.mention.path)
    )
    const skillScope = userSkillRoots.some((root) => isContainedOrEqual(root, canonicalPath))
      ? 'user'
      : 'workspace'
    const skillName = entry.mention.name?.trim() || basename(dirname(entry.mention.path)) || 'skill'

    growthStore.incrementSkillUsage({
      skillKey: canonicalPath,
      skillName,
      skillScope,
      ownerAgentId: null,
      usedByAgentId: message.targetAgentId,
      threadId: message.threadId,
      usedAt: message.createdAt
    })
  }
}

export function publishUserMessage(
  deps: MessageRecordingDeps,
  input: Pick<
    SendMessageInput,
    | 'targetAgentId'
    | 'content'
    | 'attachments'
    | 'diffReferences'
    | 'artifactSelections'
    | 'quote'
    | 'screenContext'
  > & {
    readonly threadId: string
    readonly recipientAgentIds?: readonly string[]
    readonly origin?: MessageOrigin
  },
  messageId?: string,
  pending = false
) {
  if (messageId && input.origin?.provider === 'telegram') {
    const recorded = deps.db
      .prepare(`SELECT * FROM messages WHERE id = ? AND thread_id = ?
      AND sender_type = 'user' AND json_extract(origin_json, '$.provider') = 'telegram'`)
      .get(messageId, input.threadId) as MessageRow | undefined
    if (recorded)
      return {
        userMessage: rowToMessage(recorded),
        triggerMessageId: recorded.id,
        appendThreadTitlePrompt: false
      }
  }
  const appendThreadTitlePrompt = !hasUserMessagesInThread(deps.db, input.threadId)
  const userMessage = createUserMessage(
    input.threadId,
    input.targetAgentId,
    input.content,
    Date.now(),
    input.attachments,
    input.diffReferences,
    input.recipientAgentIds,
    input.origin,
    input.artifactSelections
  )
  if (input.quote) {
    userMessage.quote = input.quote
  }
  if (input.screenContext) userMessage.screenContext = input.screenContext
  if (pending) userMessage.steerStatus = 'pending'
  if (messageId) userMessage.id = messageId
  insertMessageRow(deps.db, userMessage)
  deps.broadcast({ kind: 'message_created', message: userMessage })

  const touched = deps.repository.touchThreadUserMessage(input.threadId, userMessage.createdAt)
  if (touched) deps.broadcast({ kind: 'thread_updated', thread: touched })
  deps.distillationCoordinator?.touchThreadActivity(input.threadId, userMessage.createdAt)
  if (deps.growthStore) {
    void recordMentionedLocalSkills(deps.growthStore, userMessage).catch(() => undefined)
  }
  return { userMessage, appendThreadTitlePrompt, triggerMessageId: userMessage.id }
}

export function prepareUserMessage(
  deps: Pick<MessageRecordingDeps, 'engineSettingsStore' | 'db'>,
  thread: Thread,
  teammates: readonly Agent[],
  input: SendMessageInput & {
    readonly origin?: MessageOrigin
    readonly forceTargetAgentId?: boolean
    readonly connectorContextHintByAgentId?: ReadonlyMap<string, string>
  }
) {
  const mentions = thread.directAgentId
    ? []
    : resolveHumanMessageRecipients(input.content, teammates)
  const explicitTargets =
    input.origin || input.forceTargetAgentId
      ? (input.targetAgentIds?.length ? input.targetAgentIds : [input.targetAgentId])
          .map((id) => teammates.find((item) => item.id === id))
          .filter((item): item is Agent => Boolean(item))
      : []
  const resolvedTargets = explicitTargets.length > 0 ? explicitTargets : mentions
  const agent = thread.directAgentId
    ? teammates.find((item) => item.id === thread.directAgentId)
    : resolvedTargets[0]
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
      ...(input.quote ? { quote: validateMessageQuote(deps.db, thread.id, input.quote) } : {}),
      attachments: input.attachments ?? [],
      diffReferences: input.diffReferences ?? [],
      artifactSelections: input.artifactSelections ?? [],
      screenContext: input.screenContext,
      recipientAgentIds: resolvedTargets.map(({ id }) => id),
      origin: input.origin,
      connectorContextHint: input.connectorContextHintByAgentId?.get(agent.id),
      otherMentionedAgents:
        resolvedTargets.length > 1 ? resolvedTargets.slice(1).map(({ name }) => name) : undefined
    }
  }
}
