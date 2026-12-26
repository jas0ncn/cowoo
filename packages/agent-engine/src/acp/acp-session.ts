import { JsonRpcSession } from '../jsonrpc-session.js'
import { engineDisplayName, enginePreset } from '@cowoo/shared'
import { resolveCliExecutable } from '../resolve-cli-executable.js'
import type { AgentTurnInput, EngineNodeExecutableResolver } from '../engine-adapter-contract.js'
import type { createEngineTurnDiagnostics } from '../engine-turn-diagnostics.js'

export class AcpSession extends JsonRpcSession {
  steeringSupported = false

  static async launch(
    input: AgentTurnInput,
    diagnostics: ReturnType<typeof createEngineTurnDiagnostics>,
    resolveNodeExecutable?: EngineNodeExecutableResolver
  ) {
    const preset = enginePreset(input.engine)
    if (preset.transport !== 'acp') throw new Error('This engine requires a different transport.')

    const command = input.executableOverride?.trim() || preset.command
    if (!command) {
      const error = new Error(
        `Configure an executable for ${engineDisplayName(input.engine)} in Settings > Agent Engines.`
      )
      diagnostics.failed(error, 'executable_not_found')
      throw error
    }

    const lease = input.engine === 'opencode' ? input.session : undefined
    const nodeExecutable = await resolveNodeExecutable?.(input.engine, input.signal)
    if (input.signal.aborted) return
    const executable =
      nodeExecutable ||
      process.platform === 'win32' ||
      (input.engine === 'opencode' && !input.executableOverride?.trim())
        ? await resolveCliExecutable(preset.command ?? '', input.executableOverride, input.env)
        : command
    if (!executable) {
      const error = new Error(
        `The configured ${engineDisplayName(input.engine)} executable could not be resolved.`
      )
      diagnostics.failed(error, 'executable_not_found')
      throw error
    }
    return new AcpSession(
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
        env: input.inferenceOnly
          ? {
              ...input.env,
              OPENCODE_PERMISSION: JSON.stringify({ '*': 'deny' }),
              OPENCODE_CONFIG_CONTENT: JSON.stringify({
                permission: { '*': 'deny' },
                tools: { '*': false }
              })
            }
          : input.engine === 'antigravity'
            ? { AGY_CLI_DISABLE_AUTO_UPDATE: 'true', ...input.env }
            : input.env
      }
    )
  }
}
