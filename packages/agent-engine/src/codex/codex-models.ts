import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type {
  EngineCliSettings,
  EngineModelCatalog,
  EngineModelOption,
  TurnReasoning
} from '@cowoo/shared'
import { JsonRpcStdioClient } from '../jsonrpc-stdio-client.js'
import { dedupeModels, parsePositiveInt } from '../model-options.js'

export function parseCodexConfigModels(
  configTomlText: string,
  readFile: (filePath: string) => string | null = (p) =>
    existsSync(p) ? readFileSync(p, 'utf8') : null
): EngineModelCatalog {
  const defaultMatch = configTomlText.match(/^\s*model\s*=\s*"([^"]+)"/m)
  const catalogMatch = configTomlText.match(/^\s*model_catalog_json\s*=\s*"([^"]+)"/m)
  const configuredEffort = configTomlText.match(/^model_reasoning_effort\s*=\s*"([^"]+)"/m)?.[1]
  const defaultModel = defaultMatch?.[1] ?? null
  const collected: EngineModelOption[] = []

  const rawCatalog = readFile(catalogMatch?.[1] ?? 'models_cache.json')
  if (rawCatalog) {
    try {
      const parsed = JSON.parse(rawCatalog) as { models?: Array<Record<string, unknown>> }
      for (const item of parsed.models ?? []) {
        if (item['visibility'] === 'hidden') {
          continue
        }
        const slug = typeof item['slug'] === 'string' ? item['slug'] : null
        if (!slug) {
          continue
        }
        const levels = Array.isArray(item.supported_reasoning_levels)
          ? item.supported_reasoning_levels.flatMap((level) =>
              typeof level?.effort === 'string' && level.effort ? [level.effort] : []
            )
          : []
        const preferred = levels.includes(configuredEffort)
          ? configuredEffort
          : item.default_reasoning_level
        collected.push({
          ...(levels.length
            ? {
                reasoningLevels: [...new Set<string>(levels)],
                defaultReasoning:
                  typeof preferred === 'string' && levels.includes(preferred)
                    ? preferred
                    : undefined
              }
            : {}),
          id: slug,
          label: typeof item['display_name'] === 'string' ? item['display_name'] : slug,
          description: typeof item['description'] === 'string' ? item['description'] : undefined,
          contextWindow: parsePositiveInt(item['context_window'])
        })
      }
    } catch {
      // Ignore malformed catalog JSON.
    }
  }

  if (defaultModel) {
    collected.unshift({ id: defaultModel, label: defaultModel })
  }

  return {
    engine: 'codex',
    defaultModel,
    models: dedupeModels(collected)
  }
}

export function loadCodexModelCatalog(homeDir = homedir()): EngineModelCatalog {
  const dir = process.env.CODEX_HOME ?? join(homeDir, '.codex')
  try {
    const config = join(dir, 'config.toml')
    const configText = existsSync(config) ? readFileSync(config, 'utf8') : ''
    return parseCodexConfigModels(configText, (file) => {
      const target = resolve(dir, file)
      return existsSync(target) ? readFileSync(target, 'utf8') : null
    })
  } catch {
    return { engine: 'codex', defaultModel: null, models: [] }
  }
}

export async function refreshCodexModels(
  executable: string,
  settings: EngineCliSettings
): Promise<EngineModelCatalog> {
  const client = new JsonRpcStdioClient(
    executable,
    ['-c', 'features.memories=false', 'app-server'],
    { cwd: homedir(), env: settings.env }
  )
  const timer = setTimeout(() => client.close(), 15_000)
  try {
    await client.request('initialize', { clientInfo: { name: 'cowoo', version: '0.1.0' } })
    client.notify('initialized')
    const models: EngineModelOption[] = []
    let cursor: string | null = null
    let defaultModel: string | null = null
    do {
      const page = (await client.request('model/list', { cursor, includeHidden: false })) as {
        data: Array<{
          model: string
          displayName: string
          description: string
          hidden: boolean
          isDefault: boolean
          supportedReasoningEfforts: Array<{ reasoningEffort: string }>
          defaultReasoningEffort: string
        }>
        nextCursor: string | null
      }
      for (const item of page.data) {
        if (item.hidden) continue
        if (item.isDefault) defaultModel = item.model
        models.push({
          id: item.model,
          label: item.displayName,
          description: item.description,
          reasoningLevels: item.supportedReasoningEfforts.map((level) => level.reasoningEffort),
          defaultReasoning: item.defaultReasoningEffort
        })
      }
      cursor = page.nextCursor
    } while (cursor)
    return { engine: 'codex', defaultModel, models }
  } finally {
    clearTimeout(timer)
    client.close()
  }
}

export function resolveCodexReasoning(
  model: string | null,
  preferences: readonly (TurnReasoning | null | undefined)[]
): { model: string | null; effort?: string } {
  if (!preferences.some(Boolean)) return { model }

  const catalog = loadCodexModelCatalog()
  const effectiveModel = model ?? catalog.defaultModel
  const levels = catalog.models.find((option) => option.id === effectiveModel)?.reasoningLevels
  const reasoning = preferences.find(
    (preference) =>
      preference && preference.model === effectiveModel && levels?.includes(preference.effort)
  )
  return reasoning ? { model: reasoning.model, effort: reasoning.effort } : { model }
}
