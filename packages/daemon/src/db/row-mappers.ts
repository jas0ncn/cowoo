import {
  ArtifactSelectionRefSchema,
  ThreadAgentOverridesSchema,
  ScreenCaptureContextSchema,
  displayStructuredAgentMentions,
  summarizeTurnSteps,
  type ThreadActivity
} from '@cowoo/shared'
import type {
  Agent,
  EngineKind,
  HandoffEvent,
  Message,
  MessageStep,
  Project,
  ProjectRepo,
  Thread,
  TokenUsage,
  TransportKind,
  WorkspaceMode
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { readStoredReasoning } from '@cowoo/agent-engine'

export interface ProjectRow {
  manager_agent_id: string | null
  id: string
  name: string
  repos_json: string
  default_workspace_mode: WorkspaceMode
  created_at: number
  updated_at: number
}

export interface AgentRow {
  id: string
  scope: Agent['scope']
  project_id: string | null
  name: string
  scope_summary: string
  archived_at: number | null
  engine: EngineKind
  transport: TransportKind
  model: string | null
  reasoning_json: string | null
  permission_mode: Agent['permissionMode']
  config_json: string
  created_at: number
  updated_at: number
}

export interface ThreadRow {
  last_completed_at?: number | null
  last_user_message_at?: number | null
  latest_text_message?: string | null
  participant_agent_ids?: string | null
  direct_agent_id: string | null
  id: string
  project_id: string
  title: string
  workspace_mode: WorkspaceMode
  local_workspace_subpath?: string | null
  worktrees_json: string
  agent_overrides_json?: string | null
  pinned: number
  status: Thread['status']
  archived_at?: number | null
  created_at: number
  updated_at: number
}

export interface MessageRow {
  id: string
  thread_id: string
  sender_type: Message['senderType']
  sender_agent_id: string | null
  target_agent_id: string | null
  recipient_agent_ids_json?: string | null
  content: string
  resume_retry_json?: string | null
  attachments_json?: string
  steer_status?: Message['steerStatus'] | null
  reply_to_message_id?: string | null
  quote_json?: string | null
  diff_refs_json?: string | null
  artifact_selections_json?: string | null
  screen_context_json?: string | null
  origin_json?: string | null
  thread_origin_json?: string | null
  discussion_notice_json?: string | null
  agent_switch_notice_json?: string | null
  turn_model?: string | null
  native_turn_id?: string | null
  turn_pending?: number
  turn_anchor?: number
  turn_id?: string | null
  relay_id?: string | null
  activity_json?: string | null
  steps_json: string
  status: Message['status']
  usage_json: string | null
  created_at: number
  completed_at: number | null
}

export function rowToProject(row: ProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    ...(row.manager_agent_id && { managerAgentId: row.manager_agent_id }),
    repos: JSON.parse(row.repos_json) as ProjectRepo[],
    defaultWorkspaceMode: row.default_workspace_mode,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export function rowToAgent(row: AgentRow): Agent {
  return {
    id: row.id,
    scope: row.scope,
    projectId: row.project_id,
    name: row.name,
    scopeSummary: row.scope_summary,
    archivedAt: row.archived_at,
    engine: row.engine,
    transport: row.transport,
    model: row.model,
    reasoning: readStoredReasoning(row.reasoning_json),
    ...(row.permission_mode && { permissionMode: row.permission_mode }),
    config: JSON.parse(row.config_json) as Record<string, unknown>,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function parseThreadAgentOverrides(raw: string | null | undefined): Thread['agentOverrides'] {
  if (!raw) return undefined
  try {
    const parsed = ThreadAgentOverridesSchema.safeParse(JSON.parse(raw))
    if (!parsed.success || Object.keys(parsed.data).length === 0) return undefined
    return parsed.data
  } catch {
    return undefined
  }
}

export function rowToThread(row: ThreadRow): Thread {
  const preview = row.latest_text_message
    ? (JSON.parse(row.latest_text_message) as ThreadActivity['latestTextMessage'])
    : undefined
  const agentOverrides = parseThreadAgentOverrides(row.agent_overrides_json)

  return {
    id: row.id,
    projectId: row.project_id,
    ...(row.direct_agent_id ? { directAgentId: row.direct_agent_id } : {}),
    title: row.title,
    workspaceMode: row.workspace_mode,
    ...(row.local_workspace_subpath ? { localWorkspaceSubpath: row.local_workspace_subpath } : {}),
    worktrees: JSON.parse(row.worktrees_json) as Thread['worktrees'],
    ...(agentOverrides && { agentOverrides }),
    pinned: row.pinned === 1,
    ...(row.last_completed_at != null && { lastCompletedAt: row.last_completed_at }),
    ...(row.last_user_message_at != null && { lastUserMessageAt: row.last_user_message_at }),
    ...(row.participant_agent_ids && {
      activity: {
        ...(preview && {
          latestTextMessage: { ...preview, text: displayStructuredAgentMentions(preview.text) }
        }),
        participantAgentIds: JSON.parse(row.participant_agent_ids) as string[]
      }
    }),
    status: row.status,
    archivedAt: row.archived_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function normalizeMessageAttachments(raw: string | undefined): NonNullable<Message['attachments']> {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []

    return parsed.map((item) => {
      if (!item || typeof item !== 'object') return item as never
      const record = item as { kind?: unknown }

      return {
        ...record,
        kind: record.kind === 'folder' ? 'folder' : record.kind === 'file' ? 'file' : 'image'
      } as NonNullable<Message['attachments']>[number]
    })
  } catch {
    return []
  }
}

export function discussionIdFromRelayId(relayId?: string | null): string | undefined {
  if (!relayId?.startsWith('discussion:')) return undefined
  const id = relayId.split(':')[1]
  return id || undefined
}

function parseScreenContext(raw: string | null | undefined): Message['screenContext'] {
  if (!raw) return undefined
  try {
    return ScreenCaptureContextSchema.safeParse(JSON.parse(raw)).data
  } catch {
    return undefined
  }
}

function parseArtifactSelections(raw: string | null | undefined): Message['artifactSelections'] {
  if (!raw) return undefined
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return undefined
    const valid = parsed
      .map((item) => ArtifactSelectionRefSchema.safeParse(item))
      .filter((item) => item.success)
      .map((item) => item.data)
    return valid.length > 0 ? valid : undefined
  } catch {
    return undefined
  }
}

export function rowToMessage(row: MessageRow): Message {
  const screenContext = parseScreenContext(row.screen_context_json)
  const artifactSelections = parseArtifactSelections(row.artifact_selections_json)
  const retry =
    row.status === 'error' && row.resume_retry_json ? JSON.parse(row.resume_retry_json) : null
  const recipientAgentIds = row.recipient_agent_ids_json
    ? (JSON.parse(row.recipient_agent_ids_json) as string[])
    : []
  const steps = JSON.parse(row.steps_json) as MessageStep[]
  const activity = row.activity_json
    ? (JSON.parse(row.activity_json) as Message['activity'])
    : row.sender_type === 'agent' && row.status !== 'streaming' && steps.length > 0
      ? summarizeTurnSteps(steps)
      : undefined

  return {
    id: row.id,
    threadId: row.thread_id,
    senderType: row.sender_type,
    senderAgentId: row.sender_agent_id,
    targetAgentId: row.target_agent_id,
    ...(recipientAgentIds.length > 0 ? { recipientAgentIds } : {}),
    content: row.content,
    ...(row.thread_origin_json && {
      threadOrigin: JSON.parse(row.thread_origin_json) as Message['threadOrigin']
    }),
    ...(row.discussion_notice_json && {
      discussionNotice: JSON.parse(row.discussion_notice_json) as Message['discussionNotice']
    }),
    ...(row.agent_switch_notice_json && {
      agentSwitchNotice: JSON.parse(row.agent_switch_notice_json) as Message['agentSwitchNotice']
    }),
    ...(row.native_turn_id && { nativeTurnId: row.native_turn_id }),
    ...(row.turn_model && { turnModel: row.turn_model }),
    ...(row.turn_pending === 1 && { turnPending: true }),
    ...(row.turn_anchor === 1 && { turnAnchor: true }),
    ...(row.turn_id && { turnId: row.turn_id }),
    ...(discussionIdFromRelayId(row.relay_id) && {
      discussionId: discussionIdFromRelayId(row.relay_id)
    }),
    ...(activity && { activity }),
    attachments: normalizeMessageAttachments(row.attachments_json),
    ...(row.steer_status && { steerStatus: row.steer_status }),
    ...(row.reply_to_message_id && { replyToMessageId: row.reply_to_message_id }),
    ...(row.quote_json ? { quote: JSON.parse(row.quote_json) as Message['quote'] } : {}),
    ...(screenContext && { screenContext }),
    ...(artifactSelections && { artifactSelections }),
    ...(row.diff_refs_json
      ? { diffReferences: JSON.parse(row.diff_refs_json) as Message['diffReferences'] }
      : {}),
    ...(row.origin_json ? { origin: JSON.parse(row.origin_json) as Message['origin'] } : {}),
    steps,
    status: row.status,
    ...(retry && { resumeFailure: retry.reason, canFork: retry.canFork ?? true }),
    usage: row.usage_json ? (JSON.parse(row.usage_json) as TokenUsage) : null,
    createdAt: row.created_at,
    completedAt: row.completed_at
  }
}

export interface HandoffRow {
  confirmed_at?: number | null
  dispatched_at?: number | null
  id: string
  thread_id: string
  source_message_id: string
  from_agent_id: string
  to_agent_id: string
  pair_key: string
  title: string
  content: string
  refs_json: string
  status: HandoffEvent['status']
  created_at: number
}

export function rowToHandoff(row: HandoffRow): HandoffEvent {
  return {
    id: row.id,
    threadId: row.thread_id,
    sourceMessageId: row.source_message_id,
    ...(row.dispatched_at != null && { dispatchedAt: row.dispatched_at }),
    fromAgentId: row.from_agent_id,
    toAgentId: row.to_agent_id,
    pairKey: row.pair_key,
    title: row.title,
    content: row.content,
    refs: JSON.parse(row.refs_json) as string[],
    status: row.status,
    createdAt: row.created_at
  }
}

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
