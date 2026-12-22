import { sessionResumeError } from '../session-resume-error.js'
import { engineMentionInput } from '../engine-mention-input.js'
import { buildAcpPromptBlocks } from '../engine-image-blocks.js'
import { randomUUID } from 'node:crypto'
import {
  engineDisplayName,
  enginePreset,
  type InteractionResponseInput,
  type TokenUsage,
  type UnifiedAgentEvent
} from '@cowoo/shared'
import { normalizeAcpSessionUpdate, parseAcpUsageUpdate } from './acp-event-normalizer.js'
import { AcpAlwaysApprovedMcpTracker } from './acp-mcp-auto-approve.js'
import { AsyncEventChannel } from '../async-event-channel.js'
import type {
  AgentEngineAdapter,
  AgentTurnImageAttachment,
  AgentTurnInput,
  EngineNodeExecutableResolver,
  SteerTurnResult
} from '../engine-adapter-contract.js'
import { createEngineTurnDiagnostics, type EngineLogWriter } from '../engine-turn-diagnostics.js'
import {
  InteractionWaiterMap,
  parseAcpApprovalOptions,
  selectAcpPermissionResponse
} from '../engine-interaction-normalizer.js'
import { JsonRpcSession } from '../jsonrpc-session.js'
import type { AcpSessionOptions } from './acp-session-options.js'
import { configureAcpSession } from './acp-session-config.js'
import { resolveCliExecutable } from '../resolve-cli-executable.js'
import { AcpActiveTurns, acpSteeringSupported } from './acp-turn-steering.js'

export class AcpEngineAdapter implements AgentEngineAdapter {
  readonly transport = 'acp' as const
  private readonly pendingInteractions = new InteractionWaiterMap()
  private readonly activeTurns = new AcpActiveTurns()

  constructor(
    private readonly log?: EngineLogWriter,
    private readonly resolveNodeExecutable?: EngineNodeExecutableResolver
  ) {}

  steerTurn(
    turnKey: string,
    prompt: string,
    cwd: string,
    images?: readonly AgentTurnImageAttachment[]
  ): Promise<SteerTurnResult> {
    return this.activeTurns.steer(turnKey, prompt, cwd, images)
  }

  async *runTurn(input: AgentTurnInput): AsyncIterable<UnifiedAgentEvent> {
    const diagnostics = createEngineTurnDiagnostics(input, this.transport, this.log)
    const channel = new AsyncEventChannel<UnifiedAgentEvent>()
    const push = (event: UnifiedAgentEvent) => channel.push(event)
    const mcpAutoApprove = new AcpAlwaysApprovedMcpTracker(
      input.mcpServers,
      input.readonlyAttachmentDir,
      input.cwd
    )
    let activeSessionId: string | undefined
    let lastUsage: TokenUsage | null = null

    const preset = enginePreset(input.engine)
    if (preset.transport !== this.transport)
      throw new Error('This engine requires a different transport.')

    const command = input.executableOverride?.trim() || preset.command
    if (!command) {
      const error = new Error(
        `Configure an executable for ${engineDisplayName(input.engine)} in Settings > Agent Engines.`
      )
      diagnostics.failed(error, 'executable_not_found')
      throw error
    }

    const lease = input.engine === 'opencode' ? input.session : undefined
    const warm = lease?.resource instanceof JsonRpcSession ? lease.resource : undefined
    let rpc = warm
    if (!rpc) {
      const nodeExecutable = await this.resolveNodeExecutable?.(input.engine, input.signal)
      if (input.signal.aborted) return
      const executable =
        nodeExecutable || process.platform === 'win32'
          ? await resolveCliExecutable(preset.command ?? '', input.executableOverride, input.env)
          : command
      if (!executable) {
        const error = new Error(
          `The configured ${engineDisplayName(input.engine)} executable could not be resolved.`
        )
        diagnostics.failed(error, 'executable_not_found')
        throw error
      }
      rpc = new JsonRpcSession(
        lease,
        executable,
        [
          ...preset.args,
          ...(input.extraArgs ?? []),
          ...(input.engine === 'cursor' && input.model ? [`--model=${input.model}`] : []),
          ...(input.engine === 'antigravity' && input.permissionMode === 'full-access'
            ? ['--dangerously-skip-permissions']
            : [])
        ],
        {
          cwd: input.cwd,
          nodeExecutable,
          env:
            input.engine === 'antigravity'
              ? { AGY_CLI_DISABLE_AUTO_UPDATE: 'true', ...input.env }
              : input.env
        }
      )
    }
    const { client } = rpc
    rpc.handlers = {
      onSpawn: () => diagnostics.mark('process_spawned'),
      onStderr: diagnostics.stderr,
      onNotification: (method, params) => {
        if (
          activeSessionId &&
          method === 'session/update' &&
          (params as { sessionId?: string } | null)?.sessionId === activeSessionId
        ) {
          lastUsage = parseAcpUsageUpdate(params) ?? lastUsage
          mcpAutoApprove.observeSessionUpdate(params)
          for (const evt of normalizeAcpSessionUpdate(params)) {
            push(evt)
          }
        }
      },
      onRequest: async (method, params) => {
        if (method !== 'session/request_permission') {
          return {}
        }
        const permission = params as {
          sessionId?: string
          toolCall?: { toolCallId?: string }
          options?: { kind: string; _meta?: Record<string, unknown> }[]
        } | null
        if (!activeSessionId || permission?.sessionId !== activeSessionId || input.signal.aborted)
          return { outcome: { outcome: 'cancelled' } }
        const canAutoAllowOnce =
          !permission.toolCall?.toolCallId?.startsWith('interaction_') &&
          Array.isArray(permission.options) &&
          permission.options.some((option) => option.kind === 'allow_once') &&
          !permission.options.some((option) => option['_meta']?.['agy.security.warning'])
        const fullAccessAutoApprove =
          input.permissionMode === 'full-access' && input.engine !== 'codebuddy'
        if (
          canAutoAllowOnce &&
          (fullAccessAutoApprove ||
            mcpAutoApprove.isAlwaysApprovedPermissionRequest(permission.toolCall))
        ) {
          return selectAcpPermissionResponse(params, {
            kind: 'approval',
            decision: 'allow_once'
          })
        }
        const requestId = randomUUID()
        const detail =
          typeof params === 'object' && params !== null
            ? ((params as Record<string, unknown>)['toolCall'] ?? params)
            : params
        const title =
          typeof detail === 'object' &&
          detail !== null &&
          typeof (detail as Record<string, unknown>)['title'] === 'string'
            ? ((detail as Record<string, unknown>)['title'] as string)
            : 'Tool permission'

        push({
          type: 'permission_request',
          requestId,
          action: title,
          title,
          detail,
          options: parseAcpApprovalOptions(params)
        })
        const response = await this.pendingInteractions.wait(requestId, input.signal, {
          kind: 'approval',
          decision: 'deny'
        })
        return selectAcpPermissionResponse(params, response)
      }
    }

    const onAbort = () => client.close()
    input.signal.addEventListener('abort', onAbort, { once: true })

    const runProtocol = (async () => {
      try {
        let sessionId = input.resumeHandle?.nativeSessionId ?? ''
        if (!warm) {
          diagnostics.mark('initialize')
          const initRes = (await client.request(
            'initialize',
            {
              protocolVersion: 1,
              clientInfo: { name: 'cowoo', version: '0.0.1' },
              clientCapabilities: {
                fs: { readTextFile: false, writeTextFile: false },
                ...(input.engine === 'opencode' && {
                  _meta: { 'opencode/child-session-updates': true }
                })
              }
            },
            input.signal
          )) as {
            agentCapabilities?: {
              sessionCapabilities?: { resume?: object; fork?: object }
              loadSession?: boolean
            }
          }
          rpc.steeringSupported = acpSteeringSupported(initRes)

          diagnostics.mark('session_open')
          const mcpServers = input.mcpServers
            ? input.mcpServers.map((spec) => ({
                name: spec.name,
                command: spec.command,
                args: [...spec.args],
                env: Object.entries(spec.env).map(([name, value]) => ({ name, value }))
              }))
            : []

          let opened: AcpSessionOptions | undefined
          const caps = initRes?.agentCapabilities
          const resumeMethod = caps?.sessionCapabilities?.resume
            ? 'session/resume'
            : caps?.loadSession
              ? 'session/load'
              : null
          if (sessionId) {
            const canFork = caps?.sessionCapabilities?.fork != null
            try {
              const method = input.forkSession ? (canFork ? 'session/fork' : null) : resumeMethod
              if (!method)
                throw new Error(
                  `This ACP engine cannot ${input.forkSession ? 'fork' : 'resume'} the saved session.`
                )
              const response = await client.request<AcpSessionOptions & { sessionId?: string }>(
                method,
                { sessionId, cwd: input.cwd, mcpServers },
                input.signal
              )
              if (input.forkSession) {
                if (!response?.sessionId || response.sessionId === sessionId)
                  throw new Error('ACP did not create a separate session.')
                sessionId = response.sessionId
              } else if (response?.sessionId && response.sessionId !== sessionId)
                throw new Error('ACP returned a different session on resume.')
              opened = response
            } catch (error) {
              diagnostics.failed(error)
              push(sessionResumeError(error, canFork))
              return
            }
          } else {
            const created = (await client.request(
              'session/new',
              { cwd: input.cwd, mcpServers },
              input.signal
            )) as AcpSessionOptions & { sessionId?: string }
            if (!created?.sessionId) {
              throw new Error(
                `ACP agent "${engineDisplayName(input.engine)}" did not return sessionId from session/new.`
              )
            }
            opened = created
            sessionId = created.sessionId
          }

          if (
            input.permissionMode &&
            (input.engine === 'antigravity' || input.engine === 'codebuddy')
          ) {
            diagnostics.mark('session_configure')
            const modes =
              input.engine === 'antigravity'
                ? {
                    ask: 'default',
                    'accept-edits': 'accept-edits',
                    'full-access': 'default',
                    auto: undefined
                  }
                : {
                    ask: 'default',
                    'accept-edits': 'acceptEdits',
                    'full-access': 'fullAccess',
                    auto: 'auto'
                  }
            const value = modes[input.permissionMode]
            const option = opened?.configOptions?.find(
              (o) => o.category === 'mode' || o.id === 'mode'
            )
            if (!value) throw new Error(`Unsupported permission mode: ${input.permissionMode}`)
            if (option?.currentValue !== value) {
              const configId = option?.id ?? 'mode'
              const result = await client.request<AcpSessionOptions>(
                'session/set_config_option',
                { sessionId, configId, value },
                input.signal
              )
              if (
                !result?.configOptions?.some((o) => o.id === configId && o.currentValue === value)
              )
                throw new Error(`ACP did not confirm permission mode ${value}`)
            }
          }
          const configured = await configureAcpSession(client, sessionId, opened, {
            engine: input.engine,
            model: input.model,
            effort: input.effort,
            signal: input.signal
          })
          rpc.model = configured.model
        }
        diagnostics.mark('session_ready')
        push({ type: 'session_init', nativeSessionId: sessionId })
        const { model, steeringSupported } = rpc
        if (typeof model === 'string' && model) push({ type: 'turn_model', model })
        else if (input.model) push({ type: 'turn_model', model: null })

        diagnostics.mark('prompt')
        const userText = engineMentionInput(input.prompt, input.cwd, input.singleMountName).text
        const promptText =
          input.systemContext.trim().length > 0
            ? `${input.systemContext.trim()}\n\n---\n\n${userText}`
            : userText

        const promptBlocks = await buildAcpPromptBlocks(promptText, input.images)
        const finishActiveTurn = this.activeTurns.begin(input, client, sessionId, steeringSupported)
        try {
          activeSessionId = sessionId
          await client.request(
            'session/prompt',
            {
              sessionId,
              prompt: promptBlocks
            },
            input.signal
          )
        } finally {
          finishActiveTurn()
        }

        push(lastUsage ? { type: 'turn_complete', usage: lastUsage } : { type: 'turn_complete' })
      } catch (error) {
        if (!input.signal.aborted) {
          diagnostics.failed(error)
          push({
            type: 'error',
            message: error instanceof Error ? error.message : String(error),
            recoverable: false
          })
        }
      } finally {
        input.signal.removeEventListener('abort', onAbort)
        rpc.handlers = undefined
        if (!lease) client.close()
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
