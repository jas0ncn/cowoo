import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { EngineCliSettings, EngineModelCatalog, EngineModelOption } from '@cowoo/shared'
import { splitCliArgs } from '../cli-arg-parser.js'
import { engineExecutableCommand, engineProcessEnvironment } from '../engine-executable-command.js'
import { dedupeModels } from '../model-options.js'

const execFileAsync = promisify(execFile)

export function parseOpenCodeModels(stdout: string): EngineModelCatalog {
  const models: EngineModelOption[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const id = line.trim()
    if (!/^\S+\/\S+$/.test(id)) continue
    models.push({ id, label: id })
  }
  return { engine: 'opencode', defaultModel: null, models: dedupeModels(models) }
}

export async function refreshOpenCodeModels(
  executable: string,
  settings: EngineCliSettings,
  nodeExecutable?: string
): Promise<EngineModelCatalog> {
  const { command, args } = engineExecutableCommand(
    executable,
    [...splitCliArgs(settings.extraArgs), 'models'],
    nodeExecutable
  )
  const { stdout } = await execFileAsync(command, args, {
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024,
    env: engineProcessEnvironment(settings.env, nodeExecutable)
  })
  return parseOpenCodeModels(stdout)
}
