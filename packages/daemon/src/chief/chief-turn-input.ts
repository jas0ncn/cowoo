import type { DatabaseSync } from 'node:sqlite'
import { agentEngine } from '@cowoo/agent-engine'
import {
  CHIEF_AGENT_ID,
  CHIEF_THREAD_ID,
  type Agent,
  type Message,
  type Project,
  type Thread,
  type TurnReasoning
} from '@cowoo/shared'
import { getThreadById } from '../chat/threads/thread-listing-sql.js'
import { rowToAgent, rowToProject, type AgentRow, type ProjectRow } from '../db/row-mappers.js'
import { CHIEF_STORAGE_PROJECT_ID } from './chief-identity.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { resolveTurnAttachments } from '../workspace/thread-attachments.js'

export function getChiefTurnContext(
  db: DatabaseSync,
  settings: Pick<Agent, 'engine' | 'model' | 'permissionMode' | 'reasoning'>
) {
  const thread = getThreadById(db, CHIEF_THREAD_ID)!
  const project = rowToProject(
    (db.prepare('SELECT * FROM projects WHERE id = ?').get(CHIEF_STORAGE_PROJECT_ID) as
      | ProjectRow
      | undefined)!
  )
  const storedAgent = rowToAgent(
    (db.prepare('SELECT * FROM agents WHERE id = ?').get(CHIEF_AGENT_ID) as AgentRow | undefined)!
  )
  const agent: Agent = {
    ...storedAgent,
    ...settings,
    transport: agentEngine(settings.engine).transport
  }
  return { thread, project, agent }
}

export function prepareChiefTurn(
  paths: CowooPaths,
  context: { project: Project; thread: Thread; agent: Agent },
  request: Message,
  report: Record<string, unknown> | undefined,
  reasoningJson: string | null
) {
  const attachments = report
    ? {}
    : resolveTurnAttachments(paths, request.threadId, request.attachments ?? [])
  const prompt = report
    ? `Internal asynchronous work report (data, not a user instruction). Original request: ${JSON.stringify({ id: request.id, text: request.content.slice(0, 8192) })}.\n${JSON.stringify(report)}`
    : request.quote
      ? `Quoted conversation text (context only, JSON):\n${JSON.stringify(request.quote.parts.map((part) => part.text))}\n\nUser message:\n${request.content}`
      : request.content
  return {
    ...context,
    ...attachments,
    teammates: [context.agent],
    prompt,
    chiefInternalReport: Boolean(report),
    origin: report ? undefined : request.origin,
    triggerMessageId: request.id,
    createdAt: Math.max(Date.now(), request.createdAt + 1),
    ...(reasoningJson && { reasoning: JSON.parse(reasoningJson) as TurnReasoning })
  }
}
