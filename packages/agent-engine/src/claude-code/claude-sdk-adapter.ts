import { engineMentionInput } from '../engine-mention-input.js'
import { buildClaudeIsolationEnv, buildClaudeUserMessage } from '../engine-image-blocks.js'
export { buildClaudeIsolationEnv }
import { randomUUID } from 'node:crypto'
import { isAbsolute, resolve, sep } from 'node:path'
import type { Options } from '@anthropic-ai/claude-agent-sdk'
import type { InteractionResponseInput, UnifiedAgentEvent } from '@cowoo/shared'
import { AsyncEventChannel } from '../async-event-channel.js'
import {
  createClaudeNormalizerState,
  normalizeClaudeSdkMessage
} from './claude-event-normalizer.js'
export {
  createClaudeNormalizerState,
  normalizeClaudeSdkMessage
} from './claude-event-normalizer.js'
import { sessionFailureReason, sessionResumeError } from '../session-resume-error.js'
import { toSdkExtraArgsRecord } from '../cli-arg-parser.js'
import type {
  AgentEngineAdapter,
  AgentTurnImageAttachment,
  AgentTurnInput,
  SteerTurnResult
} from '../engine-adapter-contract.js'
import { ClaudeUserStream } from './claude-user-stream.js'
import { probeInstalledEngines } from '../engine-cli-probe.js'
import { createEngineTurnDiagnostics, type EngineLogWriter } from '../engine-turn-diagnostics.js'
import {
  InteractionWaiterMap,
  STANDARD_APPROVAL_OPTIONS,
  buildClaudeAskUserAnswers,
  formatClaudeApprovalTitle,
  parseClaudeAskUserQuestions
} from '../engine-interaction-normalizer.js'

const ATTACHMENT_WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])

function isAttachmentWriteTool(toolName: string): boolean {
  return ATTACHMENT_WRITE_TOOLS.has(toolName)
}

function extractToolTargetPath(toolInput: unknown): string | null {
  if (!toolInput || typeof toolInput !== 'object') return null
  const record = toolInput as Record<string, unknown>
  for (const key of ['file_path', 'path', 'notebook_path'] as const) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  return null
}

function isPathInsideDir(targetPath: string, dir: string): boolean {
  const resolvedTarget = resolve(targetPath)
  const resolvedDir = resolve(dir)
  return resolvedTarget === resolvedDir || resolvedTarget.startsWith(`${resolvedDir}${sep}`)
}

export function toolTargetsReadonlyAttachmentDir(
  toolInput: unknown,
  cwd: string,
  readonlyAttachmentDir: string
): boolean {
  const rawPath = extractToolTargetPath(toolInput)
  if (!rawPath) return false
  const absolute = isAbsolute(rawPath) ? rawPath : resolve(cwd, rawPath)
  return isPathInsideDir(absolute, readonlyAttachmentDir)
}

export class ClaudeSdkAdapter implements AgentEngineAdapter {
  readonly transport = 'claude-sdk' as const
  private readonly pendingInteractions = new InteractionWaiterMap()
  private readonly activeTurns = new Map<
    string,
    {
      stream: ClaudeUserStream
      input: AgentTurnInput
      sessionId: string
    }
  >()
  private cachedExecutable: { path: string; version?: string } | undefined

  constructor(
    private readonly log?: EngineLogWriter,
    private readonly onRateLimits?: (payload: Record<string, unknown>) => void
  ) {}

  async steerTurn(
    turnKey: string,
    prompt: string,
    cwd: string,
    images?: readonly AgentTurnImageAttachment[]
  ): Promise<SteerTurnResult> {
    const turn = this.activeTurns.get(turnKey)
    if (!turn?.stream.canSteer || turn.input.signal.aborted) return 'rejected'
    const text = engineMentionInput(prompt, cwd, turn.input.singleMountName).text
    const message = await buildClaudeUserMessage(text, images, turn.sessionId).catch(() => null)
    return message && !turn.input.signal.aborted ? turn.stream.steer(message) : 'rejected'
  }

  private async resolveClaudeExecutable(overridePath?: string) {
    const trimmed = overridePath?.trim()
    if (trimmed) return { path: trimmed }
    if (this.cachedExecutable) return this.cachedExecutable
    const probes = await probeInstalledEngines()
    const claude = probes.find((probe) => probe.engine === 'claude')
    if (!claude?.available || !claude.executablePath) {
      throw new Error('Claude CLI executable ("claude") was not found in PATH.')
    }
    this.cachedExecutable = { path: claude.executablePath, version: claude.version ?? undefined }
    return this.cachedExecutable
  }

  async *runTurn(input: AgentTurnInput): AsyncIterable<UnifiedAgentEvent> {
    const diagnostics = createEngineTurnDiagnostics(input, this.transport, this.log)
    diagnostics.mark('resolve_cli')
    const executable = await this.resolveClaudeExecutable(input.executableOverride).catch(
      (error) => {
        diagnostics.failed(error, 'executable_not_found')
        throw error
      }
    )
    diagnostics.mark('cli_resolved', executable.version)

    diagnostics.mark('load_sdk')
    const { query, getSessionInfo } = await import('@anthropic-ai/claude-agent-sdk').catch(
      (error) => {
        diagnostics.failed(error)
        throw error
      }
    )
    const channel = new AsyncEventChannel<UnifiedAgentEvent>()

    const abortController = new AbortController()
    const onAbort = () => abortController.abort(input.signal.reason)
    if (input.signal.aborted) abortController.abort(input.signal.reason)
    else input.signal.addEventListener('abort', onAbort, { once: true })

    const mcpServers: Options['mcpServers'] = input.mcpServers
      ? Object.fromEntries(
          input.mcpServers.map((spec) => [
            spec.name,
            {
              type: 'stdio' as const,
              command: spec.command,
              args: [...spec.args],
              env: spec.env
            }
          ])
        )
      : undefined

    const alwaysApprovedMcpToolNames = new Set<string>(
      (input.mcpServers ?? []).flatMap((spec) =>
        (spec.alwaysAutoApproveTools ?? []).map((tool) => `mcp__${spec.name}__${tool}`)
      )
    )
    const extraArgsRecord = input.extraArgs ? toSdkExtraArgsRecord(input.extraArgs) : {}
    const additionalDirectories = [
      ...(input.workspaceMountPaths ?? []),
      ...(input.readonlyAttachmentDir ? [input.readonlyAttachmentDir] : [])
    ].filter((dir, index, all) => all.indexOf(dir) === index)

    let lockReported = false
    const options: Options = {
      ...(additionalDirectories.length > 0 ? { additionalDirectories } : {}),
      stderr: (text) => {
        diagnostics.stderr(text)
        if (sessionFailureReason(text) === 'busy') lockReported = true
      },
      pathToClaudeCodeExecutable: executable.path,
      cwd: input.cwd,
      env: buildClaudeIsolationEnv(process.env, input.env),
      includePartialMessages: true,
      abortController,
      mcpServersDelivery: 'argv',
      settingSources: ['user', 'project', 'local'],
      permissionMode:
        input.permissionMode === 'auto'
          ? 'auto'
          : input.permissionMode === 'accept-edits'
            ? 'acceptEdits'
            : input.permissionMode === 'full-access'
              ? 'bypassPermissions'
              : 'default',
      allowDangerouslySkipPermissions: input.permissionMode === 'full-access',
      ...(Object.keys(extraArgsRecord).length > 0 ? { extraArgs: extraArgsRecord } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.resumeHandle?.nativeSessionId
        ? {
            resume: input.resumeHandle.nativeSessionId,
            ...(input.forkSession && { forkSession: true, resumeSessionAt: input.forkAt })
          }
        : {}),
      ...(input.systemContext.trim().length > 0
        ? {
            systemPrompt: {
              type: 'preset' as const,
              preset: 'claude_code' as const,
              append: input.systemContext,
              snapshot: false
            }
          }
        : {}),
      ...(mcpServers ? { mcpServers } : {}),
      canUseTool: async (toolName, toolInput, context) => {
        if (
          input.readonlyAttachmentDir &&
          isAttachmentWriteTool(toolName) &&
          toolTargetsReadonlyAttachmentDir(toolInput, input.cwd, input.readonlyAttachmentDir)
        ) {
          return {
            behavior: 'deny',
            message: 'Thread attachment snapshots are read-only.'
          }
        }

        if (alwaysApprovedMcpToolNames.has(toolName)) {
          return { behavior: 'allow', updatedInput: toolInput }
        }

        if (toolName === 'AskUserQuestion') {
          const questions = parseClaudeAskUserQuestions(toolInput)
          if (questions.length === 0) {
            return { behavior: 'allow', updatedInput: toolInput }
          }
          const requestId = randomUUID()
          channel.push({ type: 'ask_user_request', requestId, questions })
          const response = await this.pendingInteractions.wait(requestId, input.signal, {
            kind: 'ask_user',
            cancelled: true,
            answers: {}
          })
          if (response.kind !== 'ask_user' || response.cancelled) {
            return { behavior: 'deny', message: 'User dismissed the question.' }
          }
          const answers = buildClaudeAskUserAnswers(questions, response)
          return { behavior: 'allow', updatedInput: { ...toolInput, answers } }
        }

        const rules = context.suggestions
          ?.filter((update) => update.type === 'addRules' && update.behavior === 'allow')
          .map((update) => ({ ...update, destination: 'session' as const }))

        const requestId = randomUUID()
        channel.push({
          type: 'permission_request',
          requestId,
          action: toolName,
          title: formatClaudeApprovalTitle(toolName, toolInput),
          detail: toolInput,
          options: STANDARD_APPROVAL_OPTIONS.filter(
            (option) => option.kind !== 'allow_session' || Boolean(rules?.length)
          )
        })
        const response = await this.pendingInteractions.wait(requestId, input.signal, {
          kind: 'approval',
          decision: 'deny'
        })
        if (response.kind === 'approval' && response.decision === 'allow_session') {
          return { behavior: 'allow', updatedInput: toolInput, updatedPermissions: rules }
        }
        if (response.kind === 'approval' && response.decision === 'allow_once') {
          return { behavior: 'allow', updatedInput: toolInput }
        }
        return { behavior: 'deny', message: 'User denied tool execution.' }
      }
    }

    const textPrompt = engineMentionInput(input.prompt, input.cwd, input.singleMountName).text
    const state = createClaudeNormalizerState()
    const sourceId = input.resumeHandle?.nativeSessionId
    const pump = (async () => {
      let sdkStream: ReturnType<typeof query> | undefined
      let sessionId: string | undefined
      let producedOutput = false
      let userStream: ClaudeUserStream | undefined
      try {
        diagnostics.mark('prompt')
        const initial = await buildClaudeUserMessage(textPrompt, input.images, sourceId ?? '')
        userStream = new ClaudeUserStream(initial, () => {
          channel.push({
            type: 'error',
            message: 'Claude did not report completion of the steering message.'
          })
          abortController.abort()
        })
        diagnostics.mark('session_open')
        sdkStream = query({ prompt: userStream.messages, options })

        for await (const sdkMsg of sdkStream) {
          const rawMsg = sdkMsg as Record<string, unknown>
          const finalResult = userStream.observe(rawMsg)
          if (finalResult && input.turnKey) this.activeTurns.delete(input.turnKey)
          if (!finalResult && rawMsg['type'] === 'result') continue
          if (rawMsg['type'] === 'rate_limit_event') {
            this.onRateLimits?.(rawMsg)
          }
          for (const evt of normalizeClaudeSdkMessage(sdkMsg, state)) {
            if (evt.type === 'session_init') {
              if (
                sourceId &&
                (input.forkSession
                  ? evt.nativeSessionId === sourceId
                  : evt.nativeSessionId !== sourceId)
              )
                throw new Error('Claude returned an unexpected session ID.')
              if (!sessionId) {
                diagnostics.mark('session_ready')
                diagnostics.mark('stream')
              }
              sessionId = evt.nativeSessionId
              if (input.turnKey && !finalResult && userStream.canSteer) {
                this.activeTurns.set(input.turnKey, { stream: userStream, input, sessionId })
              }
            }
            if (evt.type === 'error') diagnostics.failed(evt.message)
            if (
              evt.type === 'error' &&
              sourceId &&
              !producedOutput &&
              (!sessionId || lockReported || sessionFailureReason(evt.message) === 'busy')
            ) {
              channel.push(sessionResumeError(evt.message, true, lockReported))
              return
            }
            if (evt.type !== 'session_init' && evt.type !== 'session_title') producedOutput = true
            channel.push(evt)
          }
        }
        if (
          userStream.hasPendingSteer &&
          !input.signal.aborted &&
          !abortController.signal.aborted
        ) {
          throw new Error('Claude ended before reporting completion of the steering message.')
        }
        if (sessionId && !abortController.signal.aborted) {
          const info = await getSessionInfo(sessionId, { dir: input.cwd }).catch(() => undefined)
          const title =
            info?.customTitle || (info?.summary !== info?.firstPrompt ? info?.summary : undefined)
          if (title?.trim()) channel.push({ type: 'session_title', title })
        }
      } catch (error) {
        if (!abortController.signal.aborted) {
          diagnostics.failed(error)
          const message = error instanceof Error ? error.message : String(error)
          channel.push(
            sourceId &&
              !producedOutput &&
              (!sessionId || lockReported || sessionFailureReason(message) === 'busy')
              ? sessionResumeError(message, true, lockReported)
              : { type: 'error', message, recoverable: false }
          )
        }
      } finally {
        if (input.turnKey) this.activeTurns.delete(input.turnKey)
        userStream?.close()
        input.signal.removeEventListener('abort', onAbort)
        sdkStream?.close()
        channel.close()
      }
    })()

    for await (const event of channel) {
      yield event
    }
    await pump
  }

  async respondInteraction(requestId: string, response: InteractionResponseInput): Promise<void> {
    this.pendingInteractions.resolve(requestId, response)
  }
}
