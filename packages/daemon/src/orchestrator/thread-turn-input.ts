import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { buildCowooMcpStdioSpecs } from '../mcp/cowoo-mcp-launcher.js'
import {
  defaultAgentPermission,
  engineDisplayName,
  resolveThreadAgent,
  type Agent,
  type DiffQuoteReference,
  type Project,
  type SendMessageInput,
  type Thread,
  type TurnReasoning,
  type Message
} from '@cowoo/shared'
import { openingRequestForTitle } from '../db/thread-title.js'
import {
  resolveTurnModel,
  validateTurnReasoning,
  splitCliArgs,
  type AgentTurnImageAttachment,
  type AgentTurnInput
} from '@cowoo/agent-engine'
import { threadAttachmentsDir, threadNotesDir } from '../paths/cowoo-paths.js'
import { fileWorkspace } from '../workspace/thread-workspace.js'
import {
  ensureLocalThreadWorkspace,
  readInheritedProjectInstructions
} from '../workspace/thread-local-workspace.js'
import { ensureProjectWorkspace } from '../workspace/workspace-provisioner.js'
import { appendTurnSystemNotes, buildAgentSystemContext } from '../prompts/agent-system-context.js'
import type { ResolvedFileAttachment } from '../workspace/thread-attachments.js'
import { loadAgentSessionHandle } from './thread-message-store.js'
import { buildAttachmentPromptContext, composeTurnPromptParts } from './thread-attachment-prompt.js'
import type { ThreadTurnRunnerDeps } from './thread-turn-runner.js'
export interface ThreadTurnRequest {
  readonly project: Project
  readonly thread: Thread
  readonly teammates: readonly Agent[]
  readonly agent: Agent
  readonly forkSession?: boolean
  readonly prompt: string
  readonly appendThreadTitlePrompt?: boolean
  readonly relayId?: string
  readonly triggerMessageId?: string
  readonly otherMentionedAgents?: readonly string[]
  readonly images?: readonly AgentTurnImageAttachment[]
  readonly fileAttachments?: readonly ResolvedFileAttachment[]
  readonly diffReferences?: readonly DiffQuoteReference[]
  readonly reasoning?: TurnReasoning
  readonly agentMessage: Message
}
export function currentAgentPermission(
  deps: Pick<ThreadTurnRunnerDeps, 'engineSettingsStore'>,
  agent: Agent
) {
  return (
    agent.permissionMode ??
    defaultAgentPermission(
      agent.engine,
      deps.engineSettingsStore?.get(agent.engine).autoApprove ?? true
    )
  )
}
export function currentAgentTurnModel(
  deps: Pick<ThreadTurnRunnerDeps, 'engineSettingsStore'>,
  agent: Agent,
  reasoning?: TurnReasoning
) {
  const settings = deps.engineSettingsStore?.get(agent.engine)
  return resolveTurnModel(
    agent.engine,
    agent.model ?? settings?.defaultModel ?? null,
    reasoning,
    agent.reasoning,
    settings?.defaultReasoning
  )
}

export function resolveMessageReasoning(
  deps: ThreadTurnRunnerDeps,
  recipients: readonly Agent[],
  input: SendMessageInput
): ReadonlyMap<string, TurnReasoning> {
  const reasoningByAgent = new Map<string, TurnReasoning>(
    Object.entries(input.reasoningByAgentId ?? {})
  )
  const onlyRecipient = recipients.length === 1 ? recipients[0] : undefined
  if (onlyRecipient && input.reasoning && !reasoningByAgent.has(onlyRecipient.id)) {
    reasoningByAgent.set(onlyRecipient.id, input.reasoning)
  }
  for (const [id, preference] of reasoningByAgent) {
    const agent = recipients.find((recipient) => recipient.id === id)
    if (!agent) throw new Error('Reasoning preferences must target a message recipient.')
    validateTurnReasoning(
      agent.engine,
      agent.model ?? deps.engineSettingsStore?.get(agent.engine).defaultModel ?? null,
      preference
    )
  }
  return reasoningByAgent
}

export async function enrichTurnInputWithSessionContext(
  deps: ThreadTurnRunnerDeps,
  threadId: string,
  rawPrompt: string,
  input: AgentTurnInput
): Promise<AgentTurnInput> {
  if (!deps.sessionContextService) return input
  const ctx = await deps.sessionContextService.buildPromptContextForMessage(threadId, rawPrompt)
  return ctx ? { ...input, prompt: `${input.prompt}\n\n${ctx}` } : input
}
export function formatDiffReferencesPromptContext(
  refs: readonly DiffQuoteReference[] | undefined
): string {
  if (!refs || refs.length === 0) return ''
  const blocks = refs.map((ref) => {
    const scope = ref.scope ?? 'line'
    const authorNote = ref.authorAgentName ? ` | last edited by @${ref.authorAgentName}` : ''
    if (scope === 'line') {
      const lineRange =
        ref.startLine === ref.endLine ? `L${ref.startLine}` : `L${ref.startLine}-L${ref.endLine}`
      const sideNote = ref.side === 'old' ? ' (old/HEAD side)' : ''
      return [
        `[${ref.repoName}/${ref.path} ${lineRange}${sideNote} | ${ref.section}${authorNote}]`,
        '```diff',
        ref.snippet.trimEnd(),
        '```'
      ].join('\n')
    }
    if (scope === 'file') {
      const stats = `+${ref.additions} -${ref.deletions}`
      const header = `[${ref.repoName}/${ref.path} (whole file) | ${stats} | ${ref.section}${authorNote}]`
      const body = ref.snippet.trimEnd()
      return body
        ? [header, '```diff', body, '```'].join('\n')
        : `${header}\n(Inspect the file diff in workspace directly if needed.)`
    }
    const label = ref.label ?? ref.repoName
    const count = ref.fileCount ?? ref.filePaths?.length ?? 1
    const stats = `+${ref.additions} -${ref.deletions}`
    const header = `[${scope}: ${label} (${count} changed files) | ${stats}${authorNote}]`
    const fileList = ref.filePaths?.length
      ? ref.filePaths.map((filePath) => `- ${filePath}`).join('\n')
      : ref.snippet.trimEnd()
    return [header, fileList, '(Inspect specific files or run git diff for full context.)']
      .filter(Boolean)
      .join('\n')
  })
  return `Referenced Git Diff Context:\n\n${blocks.join('\n\n')}`
}

export async function buildThreadTurnInput(
  deps: ThreadTurnRunnerDeps,
  params: ThreadTurnRequest,
  signal: AbortSignal
): Promise<AgentTurnInput> {
  const { project, thread, teammates, agent } = params
  const { root: cwd, mounts } = fileWorkspace(deps.paths, project, thread)
  let inheritedInstructions
  if (thread.workspaceMode === 'worktree') {
    await mkdir(cwd, { recursive: true })
  } else if (thread.localWorkspaceSubpath && project.repos[0] && mounts[0]) {
    ensureLocalThreadWorkspace(deps.paths, thread.id, mounts[0].path, mounts[0].name)
    inheritedInstructions = readInheritedProjectInstructions(
      project.repos[0].path,
      thread.localWorkspaceSubpath
    )
  } else {
    ensureProjectWorkspace(deps.paths, project.id, project.repos)
  }

  const openingRequest = openingRequestForTitle(deps.db, thread.id, agent.id)
  const diffContext = formatDiffReferencesPromptContext(params.diffReferences)
  const fileAttachments = params.fileAttachments ?? []
  const attachmentContext = await buildAttachmentPromptContext(fileAttachments)
  const rawPrompt = composeTurnPromptParts({
    diffContext,
    attachmentContext,
    prompt: params.prompt,
    hasFileAttachments: fileAttachments.length > 0
  })
  const prompt = appendTurnSystemNotes(rawPrompt, {
    agentName: agent.name,
    includeThreadTitle: Boolean(params.appendThreadTitlePrompt && openingRequest),
    otherMentionedAgents: params.otherMentionedAgents
  })
  const attachmentDir = threadAttachmentsDir(deps.paths, thread.id)
  const readonlyAttachmentDir =
    fileAttachments.length > 0 || (params.images?.length ?? 0) > 0 || existsSync(attachmentDir)
      ? attachmentDir
      : undefined

  const systemContext = await buildAgentSystemContext(
    deps.memoryStore,
    project,
    agent,
    teammates,
    { cwd, mounts, mode: thread.workspaceMode, inheritedInstructions },
    thread
  )
  const resumeHandle = loadAgentSessionHandle(deps.db, thread.id, agent)
  const checkpoint = resumeHandle
    ? undefined
    : deps.db
        .prepare(`
    SELECT m.native_turn_id AS tid, m.checkpoint_sid AS sid, m.checkpoint_engine AS engine
    FROM session_history_anchors h
    JOIN messages cutoff ON cutoff.id = h.message_id
    JOIN messages m ON m.thread_id = h.thread_id AND m.status = 'done'
      AND (m.turn_anchor = 0 OR m.id = cutoff.id OR m.completed_at <= cutoff.created_at)
    WHERE h.thread_id = ? AND h.agent_id = ?
      AND ((m.sender_type = 'agent' AND m.sender_agent_id = h.agent_id)
        OR (m.sender_type = 'user' AND m.target_agent_id = h.agent_id))
      AND (m.created_at, m.rowid) <= (cutoff.created_at, cutoff.rowid)
    ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1
  `)
        .get(thread.id, agent.id)
  const forkAt =
    checkpoint?.engine === agent.engine &&
    typeof checkpoint.tid === 'string' &&
    typeof checkpoint.sid === 'string'
      ? { tid: checkpoint.tid, sid: checkpoint.sid }
      : undefined
  const engineCli = deps.engineSettingsStore?.get(agent.engine)
  const extraEnv = engineCli && Object.keys(engineCli.env).length > 0 ? engineCli.env : undefined
  const extraArgs = engineCli?.extraArgs ? splitCliArgs(engineCli.extraArgs) : undefined

  if (engineCli && !engineCli.enabled) {
    throw new Error(
      `Engine "${engineDisplayName(agent.engine)}" is disabled in Settings > Agent Engines.`
    )
  }

  const caller = {
    projectId: project.id,
    threadId: thread.id,
    agentId: agent.id,
    sourceMessageId: params.agentMessage.id
  }
  const browserMcpEnabled = deps.browserStore?.getSettings().agentMcpEnabled ?? true
  let bearerToken = deps.daemonToken
  if (agent.engine === 'pi') {
    if (!deps.turnMcpCredentials) throw new Error('Pi requires scoped Cowoo MCP credentials.')
    bearerToken = deps.turnMcpCredentials.issue(caller, browserMcpEnabled, signal)
  }

  const effectiveAgent = resolveThreadAgent(agent, thread)

  return {
    turnKey: `${thread.id}:${agent.id}:${params.agentMessage.id}`,
    engine: agent.engine,
    cwd,
    workspaceMountPaths: mounts.map((mount) => mount.path),
    prompt,
    ...(params.images?.length ? { images: params.images } : {}),
    ...(readonlyAttachmentDir ? { readonlyAttachmentDir } : {}),
    systemContext,
    resumeHandle: forkAt
      ? { engine: agent.engine, transport: agent.transport, nativeSessionId: forkAt.sid }
      : resumeHandle,
    ...(agent.engine === 'pi' && {
      nativeSessionDirectory: join(threadNotesDir(deps.paths, thread.id), 'pi-sessions', agent.id)
    }),
    forkSession: forkAt ? true : params.forkSession,
    forkAt: forkAt?.tid,
    ...currentAgentTurnModel(deps, effectiveAgent, params.reasoning),
    executableOverride: engineCli?.executableOverride,
    extraArgs,
    env: extraEnv,
    permissionMode: currentAgentPermission(deps, effectiveAgent),
    mcpServers: buildCowooMcpStdioSpecs({
      url: deps.getDaemonUrl(),
      bearerToken,
      ...caller,
      browserMcpEnabled
    }),
    signal
  }
}
