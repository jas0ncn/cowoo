import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  createDefaultEngineCliSettings,
  type EngineKind,
  type AllEngineCliSettings,
  type EngineVersionUpdate,
  type EngineProbeStatus
} from '@cowoo/shared'

import { hasNewerRelease } from './engine-releases.js'
import { agentEngine } from './engine-registry.js'
import { engineExecutableCommand, engineProcessEnvironment } from './engine-executable-command.js'
import { resolveCliExecutable } from './resolve-cli-executable.js'

const execFileAsync = promisify(execFile)

export async function readEngineVersion(
  executablePath: string,
  env?: Record<string, string>,
  nodeExecutable?: string
): Promise<string | null> {
  try {
    const invocation = engineExecutableCommand(executablePath, ['--version'], nodeExecutable)
    const { stdout, stderr } = await execFileAsync(invocation.command, invocation.args, {
      timeout: 10_000,
      env: engineProcessEnvironment(env, nodeExecutable)
    })
    const output = (stdout || stderr).trim().split(/\r?\n/)[0]?.trim()
    return output || null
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
  settings: AllEngineCliSettings = createDefaultEngineCliSettings()
): Promise<EngineProbeStatus[]> {
  return Promise.all(
    (Object.keys(settings) as EngineKind[])
      .filter((id) => id !== 'acp_custom' || settings[id].executableOverride.trim())
      .map(async (engine) => {
        const { command, transport, models } = agentEngine(engine)
        const override = settings?.[engine]?.executableOverride?.trim() || ''
        const executablePath =
          command || override
            ? await resolveCliExecutable(command ?? '', override, settings[engine]?.env)
            : null
        const version = executablePath
          ? await readEngineVersion(executablePath, settings[engine]?.env)
          : null
        return {
          engine,
          transport,
          available: executablePath !== null,
          supportsModelDiscovery: Boolean(models),
          executablePath,
          version
        }
      })
  )
}
