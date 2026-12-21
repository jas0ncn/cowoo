import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Agent, AgentSwitchNotice, EngineKind, Message } from '@cowoo/shared'
import { insertMessageRow } from '../../chat/messages/thread-message-store.js'
import { rowToMessage, type MessageRow, withTransaction } from '../../db/row-mappers.js'
import { ModelCatalogStore } from '../../engine-models/model-catalog-store.js'
import type { CowooPaths } from '../../paths/cowoo-paths.js'
import { saveAgentSessionHandle } from './agent-session-store.js'
import type { HandoffHistoryResult } from './agent-handoff-history.js'
import {
  loadAgentHandoffById,
  loadAgentRuntimeSnapshot,
  upsertRuntimeSnapshot,
  type AgentHandoffRow,
  type SelectedModel
} from './agent-session-handoff.js'

function insertSwitchNotice(
  db: DatabaseSync,
  threadId: string,
  notice: AgentSwitchNotice,
  createdAt: number
): Message {
  const message: Message = {
    id: randomUUID(),
    threadId,
    senderType: 'system',
    senderAgentId: null,
    targetAgentId: null,
    content: '',
    agentSwitchNotice: notice,
    steps: [],
    status: 'done',
    usage: null,
    createdAt,
    completedAt: createdAt
  }
  insertMessageRow(db, message)
  db.prepare('UPDATE messages SET agent_switch_notice_json = ? WHERE id = ?').run(
    JSON.stringify(notice),
    message.id
  )
  return message
}

export function describeAgentTurnModel(
  paths: CowooPaths,
  engine: EngineKind,
  explicitModel: string | null | undefined
): SelectedModel {
  if (!explicitModel) {
    return { id: null, label: null }
  }
  const catalog = ModelCatalogStore.forPaths(paths).get(engine)?.catalog
  const label = catalog?.models.find((model) => model.id === explicitModel)?.label ?? explicitModel
  return { id: explicitModel, label }
}

export function confirmEngineSwitch(input: {
  readonly db: DatabaseSync
  readonly handoff: AgentHandoffRow
  readonly agent: Agent
  readonly nativeSessionId: string
  readonly createdAt?: number
}): Message | null {
  const { db, handoff, agent, nativeSessionId } = input
  const now = input.createdAt ?? Date.now()
  return withTransaction(db, () => {
    const current = loadAgentHandoffById(db, handoff.id)
    if (!current || current.noticeMessageId) return null

    const notice: AgentSwitchNotice = {
      id: current.id,
      agentId: current.agentId,
      agentName: agent.name,
      turnId: current.turnId,
      engineChanged: true,
      modelChanged: false,
      previousEngine: current.previousEngine,
      previousEngineName: current.previousEngineName,
      nextEngine: current.nextEngine,
      nextEngineName: current.nextEngineName
    }
    const message = insertSwitchNotice(db, current.threadId, notice, now)
    saveAgentSessionHandle(
      db,
      current.threadId,
      { ...agent, engine: current.nextEngine as Agent['engine'] },
      nativeSessionId
    )
    db.prepare(
      `UPDATE agent_session_handoffs
       SET status = 'confirmed', next_native_session_id = ?, notice_message_id = ?, confirmed_at = ?
       WHERE id = ?`
    ).run(nativeSessionId, message.id, now, current.id)
    // Some transports configure the model only after session_init.
    db.prepare(
      'DELETE FROM thread_agent_runtime_snapshots WHERE thread_id = ? AND agent_id = ?'
    ).run(current.threadId, current.agentId)
    return message
  })
}

export function applyModelSwitch(input: {
  readonly handoff?: AgentHandoffRow
  readonly db: DatabaseSync
  readonly threadId: string
  readonly agent: Agent
  readonly turnId: string
  readonly model: SelectedModel
  readonly createdAt?: number
}): Message | null {
  const { db, threadId, agent, turnId, model } = input
  const now = input.createdAt ?? Date.now()
  const snapshot = loadAgentRuntimeSnapshot(db, threadId, agent.id)
  if (!snapshot || snapshot.engine !== agent.engine) {
    upsertRuntimeSnapshot(db, { threadId, agentId: agent.id, engine: agent.engine, model })
    const previous = input.handoff
    if (previous?.previousModelKnown && previous.previousModelId !== model.id) {
      const row = db
        .prepare(`UPDATE messages SET agent_switch_notice_json = json_set(agent_switch_notice_json,
        '$.modelChanged', json('true'), '$.previousModel', ?, '$.previousModelName', ?,
        '$.nextModel', ?, '$.nextModelName', ?)
        WHERE thread_id = ? AND id = (SELECT notice_message_id FROM agent_session_handoffs
          WHERE id = ? AND turn_id = ? AND agent_id = ?) RETURNING *`)
        .get(
          previous.previousModelId,
          previous.previousModelLabel,
          model.id,
          model.label,
          threadId,
          previous.id,
          turnId,
          agent.id
        ) as MessageRow | undefined
      return row ? rowToMessage(row) : null
    }
    return null
  }
  if ((snapshot.modelId ?? null) === (model.id ?? null)) return null

  const notice: AgentSwitchNotice = {
    id: randomUUID(),
    agentId: agent.id,
    agentName: agent.name,
    turnId,
    engineChanged: false,
    modelChanged: true,
    previousModel: snapshot.modelId,
    previousModelName: snapshot.modelLabel,
    nextModel: model.id,
    nextModelName: model.label
  }
  const message = insertSwitchNotice(db, threadId, notice, now)
  upsertRuntimeSnapshot(db, { threadId, agentId: agent.id, engine: agent.engine, model })
  return message
}

export function confirmModelSwitch(input: Parameters<typeof applyModelSwitch>[0]): Message | null {
  return withTransaction(input.db, () => applyModelSwitch(input))
}

function describePreviousModel(row: AgentHandoffRow): string {
  if (!row.previousModelKnown) return 'model unknown'
  if (row.previousModelId === null) return 'default model'
  return row.previousModelLabel ?? row.previousModelId
}

export function composeHandoffPrompt(
  history: HandoffHistoryResult | null,
  handoffs: readonly AgentHandoffRow[],
  prompt: string
): string {
  const sections: string[] = []
  if (history?.text) sections.push(history.text)
  const refs = handoffs.filter((row) => row.refToken)
  if (refs.length > 0) {
    const lines = refs.map(
      (row) =>
        `- handoff:${row.refToken} — ${row.previousEngineName} (${describePreviousModel(row)}). ` +
        `Use \`cowoo session read handoff:${row.refToken} --mode outline\` to inspect this previous session ` +
        `or \`cowoo session search handoff:${row.refToken} "<query>"\` to locate a detail. ` +
        'It is read-only; tool output is omitted unless explicitly requested with `--include-tool-output`. ' +
        'If the old log is unavailable, continue from the Cowoo history and say what is missing.'
    )
    sections.push(
      [
        '[Previous engine sessions — authorized read-only references for this thread and agent]',
        ...lines
      ].join('\n')
    )
  }
  if (sections.length === 0) return prompt
  sections.push(`Current request:\n${prompt}`)
  return sections.join('\n\n')
}
