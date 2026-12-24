import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveCliExecutable } from '../resolve-cli-executable.js'
import { engineProcessEnvironment } from '../engine-executable-command.js'
import type { InteractionResponseInput, UnifiedAgentEvent } from '@cowoo/shared'
import { z } from 'zod'
import { AsyncEventChannel } from '../async-event-channel.js'
import type {
  AgentEngineAdapter,
  AgentTurnImageAttachment,
  AgentTurnInput,
  SteerTurnResult
} from '../engine-adapter-contract.js'
import { createEngineTurnDiagnostics, type EngineLogWriter } from '../engine-turn-diagnostics.js'
import { sessionResumeError } from '../session-resume-error.js'
import { PiStreamEvents, routePiDialog } from './pi-event-normalizer.js'
import { configurePiModel, PI_RPC_ARGS } from './pi-models.js'
import { PiRpcClient, PiRpcRejectedError, type PiRecord } from './pi-rpc-client.js'
import { preparePiMcp } from './pi-rpc-mcp.js'
import {
  formatPiSessionHandle,
  parsePiSessionState,
  readPiSessionHandle,
  verifyPiSessionFile
} from './pi-session.js'

const activeDirectories = new Set<string>()
const TURN_TIMEOUT_MS = 30 * 60_000
const DIALOG_TIMEOUT_MS = 2 * 60_000
const SAFE_ARGS = new Set(['--no-skills', '--no-prompt-templates', '--no-themes'])

function piImages(images: readonly AgentTurnImageAttachment[] | undefined, signal: AbortSignal) {
  return Promise.all(
    (images ?? []).map(async ({ path, mimeType }) => ({
      type: 'image',
      mimeType,
      data: (await readFile(path, { signal })).toString('base64')
    }))
  )
}

class PiRuntime {
  client?: PiRpcClient
  temp?: string
  directory?: string
  bridge?: Awaited<ReturnType<typeof preparePiMcp>>
  onEvent?: (event: PiRecord) => void
  onFailure?: (error: Error) => void

  async close() {
    await this.client?.close()
    if (this.directory) activeDirectories.delete(this.directory)
    if (this.temp) await rm(this.temp, { recursive: true, force: true }).catch(() => undefined)
  }
}

export class PiRpcAdapter implements AgentEngineAdapter {
  readonly transport = 'pi-rpc' as const
  private readonly activeTurns = new Map<
    string,
    { client: PiRpcClient; signal: AbortSignal; ask: boolean }
  >()
  private readonly dialogs = new Map<
    string,
    (response?: InteractionResponseInput) => Promise<void>
  >()

  constructor(private readonly log?: EngineLogWriter) {}

  async steerTurn(
    turnKey: string,
    prompt: string,
    _cwd: string,
    attachments?: readonly AgentTurnImageAttachment[]
  ): Promise<SteerTurnResult> {
    const turn = this.activeTurns.get(turnKey)
    if (!turn || turn.signal.aborted) return 'rejected'
    const images = await piImages(attachments, turn.signal).catch(() => null)
    if (!images || turn.signal.aborted || this.activeTurns.get(turnKey) !== turn) return 'rejected'
    try {
      await turn.client.request(
        'steer',
        {
          message: turn.ask && prompt.startsWith('/') ? `User request:\n${prompt}` : prompt,
          ...(images.length > 0 && { images })
        },
        10_000
      )
      return 'accepted'
    } catch (error) {
      return error instanceof PiRpcRejectedError ? 'rejected' : 'uncertain'
    }
  }

  async *runTurn(input: AgentTurnInput): AsyncIterable<UnifiedAgentEvent> {
    const events = new AsyncEventChannel<UnifiedAgentEvent>()
    const stopped = new AbortController()
    const signal = AbortSignal.any([input.signal, stopped.signal])
    const completed = this.execute(input, signal, (event) => events.push(event)).finally(() =>
      events.close()
    )

    try {
      yield* events
    } finally {
      stopped.abort()
      await completed
    }
  }

  async respondInteraction(requestId: string, response: InteractionResponseInput): Promise<void> {
    const send = this.dialogs.get(requestId)
    if (!send) throw new Error('The Pi interaction has expired.')

    await send(response)
  }

  private async execute(
    input: AgentTurnInput,
    signal: AbortSignal,
    emit: (event: UnifiedAgentEvent) => void
  ): Promise<void> {
    const diagnostics = createEngineTurnDiagnostics(input, this.transport, this.log)
    const dialogIds = new Set<string>()
    const lease = input.session
    const runtime = lease?.resource instanceof PiRuntime ? lease.resource : new PiRuntime()
    const warm = Boolean(runtime.client)
    let succeeded = false
    let resumeCheck = Boolean(input.resumeHandle)
    let rpcFailure: Error | undefined
    let timeout: ReturnType<typeof setTimeout> | undefined
    const settled = Promise.withResolvers<{ aborted?: boolean }>()
    const turnKey = input.turnKey
    let finished = false
    const finish = (result: { aborted?: boolean }) => {
      finished = true
      if (turnKey) this.activeTurns.delete(turnKey)
      settled.resolve(result)
    }
    const abort = () => {
      finish({ aborted: true })
      for (const id of dialogIds)
        void this.dialogs
          .get(id)?.()
          .catch(() => undefined)
      void runtime.client?.close(true)
    }
    signal.addEventListener('abort', abort, { once: true })

    try {
      signal.throwIfAborted()
      const mode = input.permissionMode ?? 'ask'
      if (mode !== 'ask' && mode !== 'full-access')
        throw new Error(`Unsupported Pi permission mode: ${mode}`)
      if (input.extraArgs?.some((arg) => !SAFE_ARGS.has(arg))) {
        throw new Error(
          'Unsupported Pi CLI arguments. Review the Pi arguments in Agent Engines settings.'
        )
      }
      if (input.forkSession) throw new Error('Pi session forks are unavailable.')

      const cwd = await realpath(input.cwd)
      const ask = mode === 'ask' && !input.inferenceOnly
      let directory = runtime.directory
      let previous: ReturnType<typeof readPiSessionHandle> | undefined
      if (!warm) {
        runtime.temp = await mkdtemp(join(tmpdir(), 'cowoo-pi-'))

        if (input.nativeSessionDirectory) {
          await mkdir(input.nativeSessionDirectory, { recursive: true, mode: 0o700 })
          directory = await realpath(input.nativeSessionDirectory)
          if (activeDirectories.has(directory)) {
            emit({
              type: 'error',
              message: 'This Pi session is already in use.',
              recoverable: true,
              canFork: false,
              ...(input.resumeHandle && { resumeFailure: 'busy' })
            })
            return
          }
          activeDirectories.add(directory)
          runtime.directory = directory
        }
      }
      if (input.resumeHandle) {
        if (
          !directory ||
          input.resumeHandle.transport !== this.transport ||
          input.resumeHandle.engine !== 'pi'
        )
          throw new Error('Invalid Pi session handle.')
        previous = readPiSessionHandle(directory, input.resumeHandle.nativeSessionId)
        await verifyPiSessionFile(previous.path, previous.id, cwd)
      }

      const context = join(runtime.temp!, 'context.md')
      await writeFile(context, input.systemContext, { mode: 0o600, signal })
      if (!runtime.client) {
        const options = { cwd, env: engineProcessEnvironment(input.env) }
        const executable =
          process.platform === 'win32'
            ? await resolveCliExecutable('pi', input.executableOverride, input.env)
            : input.executableOverride?.trim() || 'pi'
        if (!executable) throw new Error('The configured Pi executable could not be resolved.')
        const temp = runtime.temp!
        const specs = input.mcpServers ?? []
        const bridge = (runtime.bridge =
          specs.length || ask || lease
            ? await preparePiMcp(temp, specs, ask, Boolean(lease))
            : undefined)
        const args = [...PI_RPC_ARGS, ...(input.extraArgs ?? [])]
        if (input.inferenceOnly) args.push('--no-tools', '--no-skills')
        if (directory) args.push('--session-dir', directory)
        else args.push('--no-session')
        if (previous) args.push('--session', previous.path)
        if (specs.length) args.push('--extension', 'builtin:mcp')
        else args.push('--no-mcp')
        if (bridge) args.push('--extension', bridge.extension)

        if (!lease) args.push('--append-system-prompt', context)
        signal.throwIfAborted()
        runtime.client = new PiRpcClient(
          executable,
          args,
          options,
          (event) => runtime.onEvent?.(event),
          (error) => {
            lease?.invalidate()
            runtime.onFailure?.(error)
          }
        )
      }
      const client = runtime.client
      const bridge = runtime.bridge
      let prompted = false
      const stream = new PiStreamEvents(emit)
      runtime.onEvent = (event) => {
        if (signal.aborted) return
        bridge?.observe(event)
        if (event.type === 'extension_ui_request') {
          const interaction = routePiDialog(
            event,
            client,
            (send) => {
              const id = randomUUID()
              const timer = setTimeout(
                () =>
                  void this.dialogs
                    .get(id)?.()
                    .catch(() => undefined),
                DIALOG_TIMEOUT_MS
              )
              dialogIds.add(id)
              this.dialogs.set(id, async (response) => {
                clearTimeout(timer)
                this.dialogs.delete(id)
                dialogIds.delete(id)
                await send(response)
              })
              return id
            },
            bridge?.approvalTitle
          )
          if (interaction) emit(interaction)
        }
        if (!prompted) return

        stream.observe(event)
        if (event.type === 'agent_settled') finish({ aborted: event.aborted === true })
      }
      runtime.onFailure = (error) => {
        rpcFailure = error
        finish({})
      }

      diagnostics.mark('session_open')
      const state = await client.request('get_state')
      const session = directory ? parsePiSessionState(directory, state) : undefined
      if (previous && (session?.path !== previous.path || session.id !== previous.id))
        throw new Error('Pi opened a different session.')
      resumeCheck = false

      diagnostics.mark('session_configure')
      if (!warm) await configurePiModel(client, input.model, input.effort)
      if (!input.model) {
        const selected = z
          .object({ model: z.object({ provider: z.string().min(1), id: z.string().min(1) }) })
          .safeParse(state)
        if (selected.success)
          emit({
            type: 'turn_model',
            model: `${selected.data.model.provider}/${selected.data.model.id}`
          })
      }
      if (!warm && (input.mcpServers?.length || ask)) await bridge?.verify(client)
      const images = await piImages(input.images, signal)

      diagnostics.mark('prompt')
      prompted = true
      const acceptance = z
        .object({ disposition: z.enum(['handled', 'started', 'queued']) })
        .safeParse(
          await client.request('prompt', {
            message:
              ask && input.prompt.startsWith('/') ? `User request:\n${input.prompt}` : input.prompt,
            ...(images.length > 0 && { images })
          })
        )
      if (!acceptance.success) {
        throw new Error(
          'Pi RPC returned an unsupported prompt response. Cowoo requires a prompt disposition.'
        )
      }

      const { disposition } = acceptance.data
      if (disposition !== 'handled') {
        if (turnKey && !finished) this.activeTurns.set(turnKey, { client, signal, ask })
        timeout = setTimeout(() => {
          rpcFailure = new Error('Pi did not finish within the turn timeout.')
          finish({})
        }, TURN_TIMEOUT_MS)
        const result = await settled.promise
        if (rpcFailure) throw rpcFailure
        if (result.aborted) throw new Error('Pi aborted the turn.')
        if (stream.error) throw new Error(stream.error)
      }
      signal.throwIfAborted()

      if (session && !previous && disposition !== 'handled') {
        await verifyPiSessionFile(session.path, session.id, cwd)
        emit({ type: 'session_init', nativeSessionId: formatPiSessionHandle(session) })
      }
      if (lease && session && disposition !== 'handled') lease.resource = runtime
      else lease?.invalidate()
      succeeded = true
      emit({ type: 'turn_complete' })
    } catch (error) {
      diagnostics.failed(error)
      if (signal.aborted) return

      if (resumeCheck && input.resumeHandle) {
        emit(
          sessionResumeError(
            'Pi could not resume the saved session. Check that the session and workspace still exist.',
            false
          )
        )
      } else {
        const message =
          error instanceof z.ZodError
            ? 'Pi returned an incompatible RPC response.'
            : error instanceof Error
              ? error.message
              : 'Pi RPC failed.'
        emit({ type: 'error', message })
      }
    } finally {
      if (turnKey) this.activeTurns.delete(turnKey)
      if (timeout) clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
      const cancelledDialogs = [...dialogIds].map((id) => this.dialogs.get(id)?.())
      runtime.onEvent = undefined
      runtime.onFailure = undefined
      await Promise.allSettled(cancelledDialogs)
      if (!succeeded) {
        lease?.invalidate()
        await runtime.client?.close(true)
      }
      if (lease?.resource !== runtime) await runtime.close()
    }
  }
}
