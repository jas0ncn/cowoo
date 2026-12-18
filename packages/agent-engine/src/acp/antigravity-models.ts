import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { promisify } from 'node:util'
import {
  enginePreset,
  type EngineCliSettings,
  type EngineModelCatalog,
  type EngineModelOption
} from '@cowoo/shared'
import { splitCliArgs } from '../cli-arg-parser.js'
import { dedupeModels } from '../model-options.js'
import { probeAcpModelCatalog } from './acp-model-probe.js'

const execFileAsync = promisify(execFile)

export function parseAgyModelsOutput(stdout: string): EngineModelCatalog {
  const collected: EngineModelOption[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || !trimmed.includes('\t')) {
      continue
    }
    const [id, label] = trimmed.split('\t')
    if (id && label) {
      collected.push({ id: id.trim(), label: label.trim() })
    }
  }
  return {
    engine: 'antigravity',
    defaultModel: collected[0]?.id ?? null,
    models: dedupeModels(collected)
  }
}

let agyCache: { fetchedAt: number; catalog: EngineModelCatalog } | null = null
const AGY_CACHE_TTL_MS = 60_000

export async function loadAgyCatalog(): Promise<EngineModelCatalog> {
  if (agyCache && Date.now() - agyCache.fetchedAt < AGY_CACHE_TTL_MS) {
    return agyCache.catalog
  }
  try {
    const catalog = await probeAcpModelCatalog({
      engine: 'antigravity',
      executable: 'agy',
      args: enginePreset('antigravity').args,
      env: { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
      cwd: homedir()
    })
    agyCache = { fetchedAt: Date.now(), catalog }
    return catalog
  } catch {
    try {
      const { stdout } = await execFileAsync('agy', ['models'], { timeout: 6_000 })
      const catalog = parseAgyModelsOutput(stdout)
      agyCache = { fetchedAt: Date.now(), catalog }
      return catalog
    } catch {
      return { engine: 'antigravity', defaultModel: null, models: [] }
    }
  }
}

export async function refreshAntigravityModels(
  executable: string,
  settings: EngineCliSettings
): Promise<EngineModelCatalog> {
  try {
    return await probeAcpModelCatalog({
      engine: 'antigravity',
      executable,
      args: [...enginePreset('antigravity').args, ...splitCliArgs(settings.extraArgs)],
      env: {
        ...process.env,
        AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
        ...settings.env
      },
      cwd: homedir()
    })
  } catch {
    const { stdout } = await execFileAsync(executable, ['models'], {
      timeout: 10_000,
      env: { ...process.env, ...settings.env }
    })
    return parseAgyModelsOutput(stdout)
  }
}
