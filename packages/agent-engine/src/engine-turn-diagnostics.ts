import { BuiltinEngineKindSchema, type EngineKind, type TransportKind } from '@cowoo/shared'
import type { AgentTurnInput } from './engine-adapter-contract.js'
import { JsonRpcProcessExitError, JsonRpcRequestError } from './jsonrpc-stdio-client.js'
import { sessionFailureReason } from './session-resume-error.js'

type EngineLogContext = {
  turnKey?: string
  transport: TransportKind
  engine: Exclude<EngineKind, `custom:${string}`> | 'custom'
}

export type EngineDiagnosticStage =
  | 'launch'
  | 'resolve_cli'
  | 'cli_resolved'
  | 'load_sdk'
  | 'process_spawned'
  | 'initialize'
  | 'session_open'
  | 'session_configure'
  | 'session_ready'
  | 'prompt'
  | 'stream'

export type EngineFailureReason =
  | 'oauth_refresh_failed'
  | 'authentication_failed'
  | 'session_busy'
  | 'executable_not_found'
  | 'permission_denied'
  | 'cli_exit'
  | 'rpc_error'
  | 'unknown'

export type EngineLogEvent =
  | (EngineLogContext & {
      event: 'engine_launch'
      executableSource: 'override' | 'default'
      profileSource?: 'default' | 'inherited' | 'engine_settings'
      sessionMode: 'new' | 'resume' | 'fork' | 'reuse'
    })
  | (EngineLogContext & { event: 'engine_stage'; stage: EngineDiagnosticStage; version?: string })
  | (EngineLogContext & {
      event: 'engine_failed'
      stage: EngineDiagnosticStage
      reason: EngineFailureReason
      stderrSeen: boolean
      exitCode?: number | null
      signal?: NodeJS.Signals | null
      rpcCode?: number
    })

export type EngineLogWriter = (event: EngineLogEvent) => void

function classifyFailure(message: string): EngineFailureReason | undefined {
  if (/oauth\b.*\b(?:expired|refresh failed|could not be refreshed)/i.test(message)) {
    return 'oauth_refresh_failed'
  }
  if (
    /failed to authenticate|authentication failed|unauthorized|not logged in|not signed in/i.test(
      message
    )
  ) {
    return 'authentication_failed'
  }

  if (sessionFailureReason(message) === 'busy') return 'session_busy'
}

export function createEngineTurnDiagnostics(
  input: AgentTurnInput,
  transport: TransportKind,
  log?: EngineLogWriter
) {
  let stage: EngineDiagnosticStage = 'launch'
  let stderrSeen = false
  let stderrReason: EngineFailureReason | undefined
  const builtin = BuiltinEngineKindSchema.safeParse(input.engine)
  const context = {
    turnKey: input.turnKey,
    transport,
    engine: builtin.success ? builtin.data : ('custom' as const)
  }
  const profileVariable = transport === 'claude-sdk' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME'
  const configOverride = input.env?.[profileVariable]
  const configDir = configOverride ?? process.env[profileVariable]
  const profileSource = !configDir ? 'default' : configOverride ? 'engine_settings' : 'inherited'

  log?.({
    ...context,
    event: 'engine_launch',
    executableSource: input.executableOverride?.trim() ? 'override' : 'default',
    sessionMode: input.session?.resource
      ? 'reuse'
      : input.resumeHandle?.nativeSessionId
        ? input.forkSession
          ? 'fork'
          : 'resume'
        : 'new',
    ...((transport === 'claude-sdk' || transport === 'codex-app-server') && { profileSource })
  })

  return {
    mark(next: EngineDiagnosticStage, version?: string): void {
      // The child can emit spawn after the initialize request has already been queued.
      if (next !== 'process_spawned') stage = next
      const cliVersion = version?.match(/^\d{1,4}\.\d{1,4}\.\d{1,6}(?=\s|$)/)?.[0]
      log?.({ ...context, event: 'engine_stage', stage: next, version: cliVersion })
    },
    stderr(text: string): void {
      if (!log) return
      stderrSeen = true
      stderrReason = classifyFailure(text) ?? stderrReason
    },
    failed(error: unknown, fallback: EngineFailureReason = 'unknown'): void {
      if (!log || input.signal.aborted) return

      const message = error instanceof Error ? error.message : String(error)
      const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined
      const cliExitCode = message.match(/^Claude Code process exited with code (\d{1,5})\b/)?.[1]
      const processExit =
        error instanceof JsonRpcProcessExitError
          ? { exitCode: error.exitCode, signal: error.signal }
          : cliExitCode === undefined
            ? undefined
            : { exitCode: Number(cliExitCode) }
      const rpcCode =
        error instanceof JsonRpcRequestError && Number.isSafeInteger(error.rpcCode)
          ? error.rpcCode
          : undefined
      let reason = classifyFailure(message) ?? stderrReason ?? fallback

      if (code === 'ENOENT' && stage !== 'prompt') reason = 'executable_not_found'
      else if (code === 'EACCES' || code === 'EPERM') reason = 'permission_denied'
      else if (reason === 'unknown' && processExit) reason = 'cli_exit'
      else if (reason === 'unknown' && rpcCode !== undefined) reason = 'rpc_error'

      log({
        ...context,
        event: 'engine_failed',
        stage,
        reason,
        stderrSeen,
        ...processExit,
        rpcCode
      })
    }
  }
}
