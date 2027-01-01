import { MessageOriginSchema, type Project, type Thread } from '@cowoo/shared'
import { TelegramRequestStore } from '../../connectors/telegram/telegram-request-store.js'
import { withTransaction } from '../../db/row-mappers.js'
import type { ThreadTurnRunnerDeps } from './thread-turn-runner.js'
import type { ThreadTurnRequest } from './thread-turn-input.js'
import { createStreamingAgentMessage } from '../../chat/messages/thread-message-store.js'
import { loadAgentSessionHandle } from './agent-session-store.js'

export function prepareResumeRetry(
  deps: ThreadTurnRunnerDeps,
  { thread, project }: { thread: Thread; project: Project },
  messageId: string,
  forkSession: boolean,
  isBusy: (agentId: string) => boolean,
  daemonInstanceId: string
): ThreadTurnRequest {
  const threadId = thread.id
  const row = deps.db
    .prepare(
      "SELECT sender_agent_id, created_at, resume_retry_json, relay_id FROM messages WHERE id = ? AND thread_id = ? AND status = 'error' AND resume_retry_json IS NOT NULL"
    )
    .get(messageId, threadId) as
    | {
        sender_agent_id: string
        created_at: number
        resume_retry_json: string
        relay_id: string | null
      }
    | undefined
  if (!row) throw new Error('This turn is no longer waiting for a retry.')
  const teammates = deps.repository.listProjectAgents(project.id)
  const agent = teammates.find((a) => a.id === row.sender_agent_id && a.archivedAt == null)
  const retry = JSON.parse(row.resume_retry_json) as Pick<
    ThreadTurnRequest,
    | 'prompt'
    | 'images'
    | 'fileAttachments'
    | 'folderAttachments'
    | 'diffReferences'
    | 'artifactSelections'
    | 'screenContext'
    | 'reasoning'
    | 'triggerMessageId'
    | 'otherMentionedAgents'
    | 'appendThreadTitlePrompt'
  > & { sessionId: string; engine?: string; canFork?: boolean }
  if (
    !agent ||
    agent.engine !== (retry.engine ?? 'codex') ||
    loadAgentSessionHandle(deps.db, threadId, agent)?.nativeSessionId !== retry.sessionId
  )
    throw new Error('The original session is no longer assigned to this agent.')
  if (forkSession && retry.canFork === false)
    throw new Error('This engine does not support session forks.')
  if (isBusy(agent.id)) throw new Error('This agent already has an active turn.')
  const agentMessage = {
    ...createStreamingAgentMessage(
      threadId,
      agent.id,
      row.created_at,
      undefined,
      retry.triggerMessageId
    ),
    id: messageId
  }
  withTransaction(deps.db, () => {
    const claimed = deps.db
      .prepare(
        `UPDATE messages
         SET resume_retry_json = NULL, turn_model = NULL, status = 'streaming', content = '',
             completed_at = NULL, streaming_owner_id = ?, streaming_owner_pid = ?
         WHERE id = ? AND status = 'error' AND resume_retry_json IS NOT NULL`
      )
      .run(daemonInstanceId, process.pid, messageId)
    if (!claimed.changes) throw new Error('This turn has already been retried.')
    new TelegramRequestStore(deps.db).revokeOwnerDelegation(messageId)
  })
  deps.broadcast({ kind: 'message_updated', message: agentMessage })
  const source =
    retry.triggerMessageId &&
    (deps.db
      .prepare(`SELECT origin_json FROM messages WHERE id = ?
    AND thread_id = ? AND json_extract(origin_json, '$.provider') = 'telegram'`)
      .get(retry.triggerMessageId, threadId) as { origin_json: string } | undefined)
  const origin = source ? MessageOriginSchema.parse(JSON.parse(source.origin_json)) : undefined
  return {
    ...retry,
    forkSession,
    project,
    thread,
    teammates,
    agent,
    agentMessage,
    ...(row.relay_id && { relayId: row.relay_id }),
    ...(origin && { origin })
  }
}
