import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { EngineCliSettings, EngineModelCatalog, EngineModelOption } from '@cowoo/shared'

const execFileAsync = promisify(execFile)

export function parseOpenCodeModels(stdout: string): EngineModelCatalog {
  const entries = stdout.split(/^(?=\S+\/\S+\r?$)/m)
  const models: EngineModelOption[] = []
  for (const entry of entries) {
    const newline = entry.indexOf('\n')
    if (newline < 0) continue
    const id = entry.slice(0, newline).trim()
    if (!id.includes('/')) continue
    const raw = JSON.parse(entry.slice(newline + 1)) as {
      name?: string
      variants?: Record<string, unknown>
      limit?: { context?: number }
    }
    const reasoningLevels = Object.keys(raw.variants ?? {})
    models.push({
      id,
      label: raw.name || id,
      ...(reasoningLevels.length ? { reasoningLevels } : {}),
      ...(raw.limit?.context ? { contextWindow: raw.limit.context } : {})
    })
  }
  return { engine: 'opencode', defaultModel: null, models }
}

export async function refreshOpenCodeModels(
  executable: string,
  settings: EngineCliSettings
): Promise<EngineModelCatalog> {
  const { stdout } = await execFileAsync(executable, ['models', '--verbose', '--refresh'], {
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, ...settings.env }
  })
  return parseOpenCodeModels(stdout)
}
