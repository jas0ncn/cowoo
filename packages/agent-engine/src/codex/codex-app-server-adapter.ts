import { sessionResumeError } from '../session-resume-error.js'
import { engineMentionInput } from '../engine-mention-input.js'
import { openSavedCodexSession } from './codex-session-resume.js'
import { randomUUID } from 'node:crypto'
import type { InteractionResponseInput, TokenUsage, UnifiedAgentEvent } from '@cowoo/shared'
import { AsyncEventChannel } from '../async-event-channel.js'
import { normalizeCodexNotification, parseCodexTokenUsage } from './codex-event-normalizer.js'
import { buildCodexLaunchArgs } from './codex-launch-args.js'
import type {
  AgentEngineAdapter,
  AgentTurnImageAttachment,
  AgentTurnInput,
  SteerTurnResult
} from '../engine-adapter-contract.js'
import { createEngineTurnDiagnostics, type EngineLogWriter } from '../engine-turn-diagnostics.js'
import {
  InteractionWaiterMap,
  STANDARD_APPROVAL_OPTIONS,
  buildCodexUserInputResponse,
  formatCodexApprovalTitle,
  mapCodexApprovalDecision,
  parseCodexUserInputQuestions
} from '../engine-interaction-normalizer.js'
import { JsonRpcRequestError, JsonRpcStdioClient } from '../jsonrpc-stdio-client.js'
import { resolveCliExecutable } from '../resolve-cli-executable.js'

export class CodexAppServerAdapter implements AgentEngineAdapter {
  readonly transport = 'codex-app-server' as const
  private readonly pendingInteractions = new InteractionWaiterMap()
  private readonly activeTurns = new Map<
    string,
    {
      client: JsonRpcStdioClient
      threadId: string
      turnId: string | null
      singleMountName?: string
    }
  >()

  constructor(
    private readonly log?: EngineLogWriter,
    private readonly onRateLimits?: (payload: unknown) => void
  ) {}

  async steerTurn(
    turnKey: string,
    prompt: string,
    cwd: string,
    images?: readonly AgentTurnImageAttachment[]
  ): Promise<SteerTurnResult> {
    const active = this.activeTurns.get(turnKey)
    if (!active?.turnId) return 'rejected'
    try {
      await active.client.request(
        'turn/steer',
        {
          threadId: active.threadId,
          expectedTurnId: active.turnId,
          input: [
            ...engineMentionInput(prompt, cwd, active.singleMountName).codex,
            ...(images ?? []).map((image) => ({
              type: 'localImage' as const,
              path: image.path
            }))
          ]
        },
        AbortSignal.timeout(10_000)
      )
      return 'accepted'
    } catch (error) {
      return error instanceof JsonRpcRequestError ? 'rejected' : 'uncertain'
    }
  }

  async *runTurn(input: AgentTurnInput): AsyncIterable<UnifiedAgentEvent> {
    const diagnostics = createEngineTurnDiagnostics(input, this.transport, this.log)
    const channel = new AsyncEventChannel<UnifiedAgentEvent>()
    const mcpSpecs = input.mcpServers ?? []
    const args = buildCodexLaunchArgs({
      mcpSpecs,
      autoApprovePermissions:
        input.permissionMode === 'auto' || input.permissionMode === 'full-access',
      extraArgs: input.extraArgs
    })

    let parentThreadId: string | undefined
    let lastUsage: TokenUsage | null = null
    let turnSettled = false
    let streaming = false
    const { promise: turnFinished, resolve: resolveTurnFinished } = Promise.withResolvers<void>()

    const executable = await resolveCliExecutable('codex', input.executableOverride, input.env)
    if (!executable && process.platform === 'win32') {
      const error = new Error('The configured Codex executable could not be resolved.')
      diagnostics.failed(error, 'executable_not_found')
      throw error
    }
    const client = new JsonRpcStdioClient(
      executable ?? (input.executableOverride?.trim() || 'codex'),
      args,
      { cwd: input.cwd, env: input.env },
      {
        onSpawn: () => diagnostics.mark('process_spawned'),
        onStderr: diagnostics.stderr,
        onExit: (error) => {
          if (!streaming || turnSettled || input.signal.aborted) return

          diagnostics.failed(error)
          channel.push({ type: 'error', message: error.message, recoverable: false })
          resolveTurnFinished?.()
        },
        onNotification: (method, params) => {
          if (method === 'account/rateLimits/updated') {
            this.onRateLimits?.(params)
          }
          if (
            !parentThreadId ||
            (params as { threadId?: string } | null)?.threadId !== parentThreadId
          )
            return
          if (method === 'turn/started' && input.turnKey) {
            const turnId = (params as { turn?: { id?: string } } | undefined)?.turn?.id
            const entry = this.activeTurns.get(input.turnKey)
            if (entry && turnId) entry.turnId = turnId
          }
          if (method === 'thread/tokenUsage/updated') {
            lastUsage = parseCodexTokenUsage(params) ?? lastUsage
          }
          for (const normalized of normalizeCodexNotification(method, params)) {
            const evt =
              normalized.type === 'turn_complete' && lastUsage
                ? { ...normalized, usage: lastUsage }
                : normalized
            channel.push(evt)
            if (evt.type === 'turn_complete' || (evt.type === 'error' && !evt.recoverable)) {
              if (!turnSettled && evt.type === 'error') diagnostics.failed(evt.message)
              turnSettled = true
              resolveTurnFinished?.()
            }
          }
        },
        onRequest: async (method, params) => {
          if (method === 'item/tool/requestUserInput') {
            const questions = parseCodexUserInputQuestions(params)
            if (questions.length === 0) {
              return { answers: {} }
            }
            const requestId = randomUUID()
            channel.push({ type: 'ask_user_request', requestId, questions })
            const response = await this.pendingInteractions.wait(requestId, input.signal, {
              kind: 'ask_user',
              cancelled: true,
              answers: {}
            })
            return buildCodexUserInputResponse(questions, response)
          }

          const mcp = method === 'mcpServer/elicitation/request'
          const payload = params as {
            message?: string
            mode?: string
            threadId?: string
            requestedSchema?: { type?: string; properties?: Record<string, unknown> }
            _meta?: { codex_approval_kind?: string; persist?: unknown }
            permissions?: Record<string, unknown>
          } | null
          const persist = payload?.['_meta']?.persist
          const supportsSession =
            persist === 'session' || (Array.isArray(persist) && persist.includes('session'))
          if (
            mcp &&
            (payload?.['_meta']?.codex_approval_kind !== 'mcp_tool_call' ||
              payload.mode !== 'form' ||
              (payload.requestedSchema != null &&
                (payload.requestedSchema.type !== 'object' ||
                  !payload.requestedSchema.properties ||
                  typeof payload.requestedSchema.properties !== 'object' ||
                  Array.isArray(payload.requestedSchema.properties) ||
                  Object.keys(payload.requestedSchema.properties).length > 0)))
          ) {
            return { action: 'decline', content: null, _meta: null }
          }
          if (mcp || method.includes('Approval') || method.includes('approval')) {
            const requestId = randomUUID()
            channel.push({
              type: 'permission_request',
              requestId,
              action: method,
              title:
                mcp && typeof payload?.message === 'string'
                  ? payload.message
                  : formatCodexApprovalTitle(method, params),
              detail: params,
              options: STANDARD_APPROVAL_OPTIONS.filter(
                (option) => !mcp || supportsSession || option.kind !== 'allow_session'
              )
            })
            const response = await this.pendingInteractions.wait(requestId, input.signal, {
              kind: 'approval',
              decision: 'deny'
            })
            const decision = mapCodexApprovalDecision(response)
            if (mcp)
              return {
                action: decision === 'decline' ? 'decline' : 'accept',
                content: null,
                _meta:
                  supportsSession && decision === 'acceptForSession' ? { persist: 'session' } : null
              }
            if (method === 'item/permissions/requestApproval')
              return {
                permissions: decision === 'decline' ? {} : (payload?.permissions ?? {}),
                scope: decision === 'acceptForSession' ? 'session' : 'turn'
              }
            return { decision }
          }

          return {}
        }
      }
    )

    const onAbort = () => {
      resolveTurnFinished?.()
      client.close()
    }
    input.signal.addEventListener('abort', onAbort, { once: true })

    const runProtocol = (async () => {
      try {
        diagnostics.mark('initialize')
        await client.request(
          'initialize',
          {
            clientInfo: { name: 'cowoo', title: 'Cowoo', version: '0.0.1' },
            capabilities: { experimentalApi: true }
          },
          input.signal
        )
        client.notify('initialized')

        diagnostics.mark('session_open')
        const workspaceOptions = {
          cwd: input.cwd,
          approvalPolicy: input.permissionMode === 'full-access' ? 'never' : 'on-request',
          ...(input.permissionMode !== 'full-access' && {
            approvalsReviewer: input.permissionMode === 'auto' ? 'auto_review' : 'user'
          }),
          sandbox:
            input.permissionMode === 'full-access'
              ? 'danger-full-access'
              : input.permissionMode === 'auto'
                ? 'workspace-write'
                : 'read-only',
          // Local multi-repo mounts can point outside the symlink workspace.
          // Intentionally never add input.readonlyAttachmentDir — attachment snapshots stay read-only.
          config: { 'sandbox_workspace_write.writable_roots': input.workspaceMountPaths ?? [] }
        }
        let threadId = input.resumeHandle?.nativeSessionId ?? ''
        let sessionModel: string | undefined
        let nativeTitle: string | null | undefined
        if (threadId) {
          try {
            const session = await openSavedCodexSession(
              client,
              threadId,
              {
                ...workspaceOptions,
                developerInstructions: input.systemContext,
                ...(input.forkSession && input.model && { model: input.model })
              },
              input.signal,
              input.forkSession,
              input.forkAt
            )
            threadId = session.id
            sessionModel = session.model
            nativeTitle = session.name
          } catch (error) {
            if (!input.signal.aborted) {
              diagnostics.failed(error)
              channel.push(sessionResumeError(error, true))
            }
            return
          }
        } else {
          const started = (await client.request(
            'thread/start',
            {
              ...workspaceOptions,
              ...(input.model ? { model: input.model } : {}),
              ...(input.systemContext.trim().length > 0
                ? { developerInstructions: input.systemContext }
                : {})
            },
            input.signal
          )) as { model?: string; thread?: { id?: string; name?: string | null } }
          if (!started?.thread?.id) {
            throw new Error('Codex app-server did not return thread.id from thread/start.')
          }
          sessionModel = started.model
          nativeTitle = started.thread.name
          threadId = started.thread.id
        }

        if (!input.model && typeof sessionModel === 'string' && sessionModel)
          channel.push({ type: 'turn_model', model: sessionModel })
        parentThreadId = threadId
        diagnostics.mark('session_ready')
        channel.push({ type: 'session_init', nativeSessionId: threadId })
        if (nativeTitle?.trim()) channel.push({ type: 'session_title', title: nativeTitle })

        if (input.turnKey) {
          this.activeTurns.set(input.turnKey, {
            client,
            threadId,
            turnId: null,
            singleMountName: input.singleMountName
          })
        }

        diagnostics.mark('prompt')
        const turnStarted = (await client.request(
          'turn/start',
          {
            threadId,
            cwd: input.cwd,
            ...(input.model ? { model: input.model } : {}),
            ...(input.effort ? { effort: input.effort } : {}),
            input: [
              ...engineMentionInput(input.prompt, input.cwd, input.singleMountName).codex,
              ...(input.images ?? []).map((image) => ({
                type: 'localImage' as const,
                path: image.path
              }))
            ]
          },
          input.signal
        )) as { turn?: { id?: string } } | undefined
        if (input.turnKey && turnStarted?.turn?.id) {
          const entry = this.activeTurns.get(input.turnKey)
          if (entry) entry.turnId = turnStarted.turn.id
        }

        streaming = true
        if (!turnSettled) diagnostics.mark('stream')
        await turnFinished
      } catch (error) {
        if (!input.signal.aborted) {
          diagnostics.failed(error)
          channel.push({
            type: 'error',
            message: error instanceof Error ? error.message : String(error),
            recoverable: false
          })
        }
      } finally {
        if (input.turnKey) this.activeTurns.delete(input.turnKey)
        input.signal.removeEventListener('abort', onAbort)
        client.close()
        channel.close()
      }
    })()

    for await (const event of channel) {
      yield event
    }
    await runProtocol
  }

  async respondInteraction(requestId: string, response: InteractionResponseInput): Promise<void> {
    this.pendingInteractions.resolve(requestId, response)
  }
}
