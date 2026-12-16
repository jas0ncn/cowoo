import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  configuredEngineExecutable,
  createDefaultEngineCliSettings,
  engineCompatibilityIssue,
  type EngineCliSettings,
  type EngineKind,
  type AllEngineCliSettings,
  type EngineVersionUpdate,
  type EngineProbeStatus
} from '@cowoo/shared'

import { hasNewerRelease } from './engine-releases.js'
import { agentEngine } from './engine-registry.js'
import { engineExecutableCommand, engineProcessEnvironment } from './engine-executable-command.js'
import { resolveCliExecutable } from './resolve-cli-executable.js'
import type { EngineNodeExecutableResolver } from './engine-adapter-contract.js'

const execFileAsync = promisify(execFile)

export async function readEngineVersion(
  executablePath: string,
  env?: Record<string, string>,
  nodeExecutable?: string,
  signal?: AbortSignal
): Promise<string | null> {
  try {
    signal?.throwIfAborted()
    const invocation = engineExecutableCommand(executablePath, ['--version'], nodeExecutable)
    const command = execFileAsync(invocation.command, invocation.args, {
      timeout: 10_000,
      env: engineProcessEnvironment(env, nodeExecutable),
      ...(signal && { signal, killSignal: 'SIGKILL' })
    })
    const closed = new Promise<void>((resolve) => command.child.once('close', () => resolve()))
    try {
      const { stdout, stderr } = await command
      const output = (stdout || stderr).trim().split(/\r?\n/)[0]?.trim()
      return output || null
    } finally {
      await closed
    }
  } catch {
    return null
  }
}

export async function checkEngineUpdates(
  probes: readonly EngineProbeStatus[]
): Promise<EngineVersionUpdate[]> {
  const results = await Promise.all(
    probes.map(async ({ engine, available, version }) => {
      if (!available || !version) return

      try {
        const latestVersion = await agentEngine(engine).latestVersion?.()
        if (latestVersion && hasNewerRelease(version, latestVersion, engine === 'cursor')) {
          return { engine, installedVersion: version, latestVersion }
        }
      } catch {
        // Offline and unavailable release feeds leave the local CLI usable.
      }
    })
  )

  return results.filter((update) => update !== undefined)
}

export async function probeInstalledEngines(
  settings: AllEngineCliSettings = createDefaultEngineCliSettings(),
  resolveInstalledNode?: EngineNodeExecutableResolver
): Promise<EngineProbeStatus[]> {
  return Promise.all(
    (Object.keys(settings) as EngineKind[])
      .filter((id) => id !== 'acp_custom' || settings[id].executableOverride.trim())
      .map((engine) => probeInstalledEngine(engine, settings[engine]!, resolveInstalledNode))
  )
}

export async function probeInstalledEngine(
  engine: EngineKind,
  settings: EngineCliSettings,
  resolveInstalledNode?: EngineNodeExecutableResolver,
  signal?: AbortSignal
): Promise<EngineProbeStatus> {
  const { command, transport, models } = agentEngine(engine)
  const override = configuredEngineExecutable(settings)
  const executablePath =
    command || override ? await resolveCliExecutable(command ?? '', override, settings.env) : null
  const version = executablePath
    ? await readEngineVersion(
        executablePath,
        settings.env,
        await resolveInstalledNode?.(engine),
        signal
      )
    : null
  const compatibilityIssue = engineCompatibilityIssue(engine, version)
  return {
    engine,
    transport,
    available:
      executablePath !== null &&
      (version !== null || engine.startsWith('custom:') || engine === 'acp_custom'),
    ...(compatibilityIssue && { compatibilityIssue }),
    supportsModelDiscovery: Boolean(models) && !compatibilityIssue,
    executablePath,
    version
  }
}
