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
import { traeConfigArgs } from '../trae-cli-args.js'

const AUTH_ERROR_MESSAGE = 'Sign in to TRAE CLI with `traecli login` to view available models.'

let cachedTraeCatalog: EngineModelCatalog | null = null

export function resetTraeModelCache(): void {
  cachedTraeCatalog = null
}

function isBackendDefault(record: Record<string, unknown>): boolean {
  if (record['isDefault'] === true || record['is_default'] === true) return true
  const camel = record['businessMetadata'] as Record<string, unknown> | null | undefined
  if (camel?.['backend_is_default'] === true) return true
  const snake = record['business_metadata'] as Record<string, unknown> | null | undefined
  return snake?.['backend_is_default'] === true
}

function readReasoningLevels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const levels: string[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const effort = record['effort'] ?? record['reasoningEffort']
    if (typeof effort === 'string' && effort.trim()) levels.push(effort.trim())
  }
  return [...new Set(levels)]
}

export function parseTraeConfigModels(
  configTomlText: string,
  readCatalog: (configuredPath?: string) => string | null
): EngineModelCatalog {
  const configuredModel = configTomlText.match(/^\s*model\s*=\s*"([^"]+)"/m)?.[1] ?? null
  const catalogPath = configTomlText.match(/^\s*model_catalog_json\s*=\s*"([^"]+)"/m)?.[1]
  const configuredEffort = configTomlText.match(/^model_reasoning_effort\s*=\s*"([^"]+)"/m)?.[1]

  const collected: EngineModelOption[] = []
  let backendDefault: string | null = null

  const rawCatalog = readCatalog(catalogPath)
  if (rawCatalog) {
    try {
      const parsed = JSON.parse(rawCatalog) as { models?: Array<Record<string, unknown>> }
      for (const item of parsed.models ?? []) {
        if (item['visibility'] === 'hidden') continue
        const slug =
          typeof item['slug'] === 'string' && item['slug'].trim()
            ? item['slug'].trim()
            : typeof item['model'] === 'string' && item['model'].trim()
              ? item['model'].trim()
              : null
        if (!slug) continue

        if (!backendDefault && isBackendDefault(item)) backendDefault = slug

        const levels = readReasoningLevels(
          item['supported_reasoning_levels'] ?? item['supportedReasoningEfforts']
        )
        const itemDefaultEffort =
          typeof item['default_reasoning_level'] === 'string'
            ? item['default_reasoning_level']
            : typeof item['defaultReasoningEffort'] === 'string'
              ? item['defaultReasoningEffort']
              : undefined
        const preferred =
          configuredEffort && levels.includes(configuredEffort)
            ? configuredEffort
            : itemDefaultEffort

        const displayName =
          typeof item['display_name'] === 'string' && item['display_name'].trim()
            ? item['display_name'].trim()
            : typeof item['displayName'] === 'string' && item['displayName'].trim()
              ? item['displayName'].trim()
              : slug

        collected.push({
          ...(levels.length > 0 && {
            reasoningLevels: levels,
            ...(preferred && levels.includes(preferred) && { defaultReasoning: preferred })
          }),
          id: slug,
          label: displayName,
          ...(typeof item['description'] === 'string' &&
            item['description'].trim() && { description: item['description'] }),
          ...(parsePositiveInt(item['context_window'] ?? item['contextWindow']) && {
            contextWindow: parsePositiveInt(item['context_window'] ?? item['contextWindow'])
          })
        })
      }
    } catch {
      // Ignore malformed cache JSON so live RPC refresh remains available.
    }
  }

  if (configuredModel) {
    collected.unshift({ id: configuredModel, label: configuredModel })
  }

  return {
    engine: 'trae',
    defaultModel: configuredModel ?? backendDefault,
    models: dedupeModels(collected)
  }
}

function readFirstExistingFile(paths: readonly string[]): string | null {
  for (const file of paths) {
    if (existsSync(file)) return readFileSync(file, 'utf8')
  }
  return null
}

export function loadTraeModelCatalog(homeDir = homedir()): EngineModelCatalog {
  const traeHome = process.env.TRAE_HOME?.trim() || join(homeDir, '.trae')
  const traeCliHome = process.env.TRAECLI_HOME?.trim() || null
  try {
    const config = join(traeHome, 'traecli.toml')
    const configText = existsSync(config) ? readFileSync(config, 'utf8') : ''
    const parsed = parseTraeConfigModels(configText, (configuredPath) => {
      const candidates: string[] = []
      if (configuredPath) candidates.push(resolve(traeHome, configuredPath))
      if (traeCliHome) candidates.push(join(traeCliHome, 'models_cache.json'))
      candidates.push(join(traeHome, 'cli', 'models_cache.json'))
      candidates.push(join(traeHome, 'models_cache.json'))
      return readFirstExistingFile(candidates)
    })
    if (parsed.models.length > 0) {
      return parsed
    }
    if (cachedTraeCatalog && cachedTraeCatalog.models.length > 0) {
      return cachedTraeCatalog
    }
    return { engine: 'trae', defaultModel: parsed.defaultModel, models: [] }
  } catch {
    return cachedTraeCatalog ?? { engine: 'trae', defaultModel: null, models: [] }
  }
}

export async function refreshTraeModels(
  executable: string,
  settings: EngineCliSettings
): Promise<EngineModelCatalog> {
  const client = new JsonRpcStdioClient(
    executable,
    ['app-server', '-c', 'features.memories=false', ...traeConfigArgs(settings.extraArgs)],
    { cwd: homedir(), env: settings.env }
  )
  const signal = AbortSignal.timeout(15_000)
  try {
    await client.request(
      'initialize',
      {
        clientInfo: { name: 'cowoo', title: 'Cowoo', version: '0.1.0' },
        capabilities: { experimentalApi: true }
      },
      signal
    )
    client.notify('initialized')

    const models: EngineModelOption[] = []
    let cursor: string | null = null
    let defaultModel: string | null = null
    do {
      const page = (await client.request(
        'model/list',
        { cursor, includeHidden: false },
        signal
      )) as {
        data?: Array<Record<string, unknown>>
        nextCursor?: string | null
      }
      for (const item of page?.data ?? []) {
        const modelId = typeof item['model'] === 'string' ? item['model'].trim() : ''
        if (item['hidden'] === true || !modelId) continue
        if (!defaultModel && isBackendDefault(item)) defaultModel = modelId
        const reasoningLevels = readReasoningLevels(
          item['supportedReasoningEfforts'] ?? item['supported_reasoning_levels']
        )
        const defaultEffort =
          typeof item['defaultReasoningEffort'] === 'string'
            ? item['defaultReasoningEffort']
            : undefined
        const displayName =
          typeof item['displayName'] === 'string' && item['displayName'].trim()
            ? item['displayName'].trim()
            : modelId
        const description =
          typeof item['description'] === 'string' && item['description'].trim()
            ? item['description']
            : undefined
        const contextWindow = parsePositiveInt(item['contextWindow'] ?? item['context_window'])
        models.push({
          id: modelId,
          label: displayName,
          ...(description && { description }),
          ...(contextWindow && { contextWindow }),
          ...(reasoningLevels.length > 0 && {
            reasoningLevels,
            ...(defaultEffort &&
              reasoningLevels.includes(defaultEffort) && {
                defaultReasoning: defaultEffort
              })
          })
        })
      }
      cursor = page?.nextCursor ?? null
    } while (cursor)

    if (models.length === 0) {
      const account = (await client
        .request<{
          account?: unknown
          requiresAuth?: boolean
          requiresOpenaiAuth?: boolean
        }>('account/read', {}, signal)
        .catch(() => null)) as {
        account?: unknown
        requiresAuth?: boolean
        requiresOpenaiAuth?: boolean
      } | null
      if (account?.account === null && (account.requiresAuth || account.requiresOpenaiAuth)) {
        throw new Error(AUTH_ERROR_MESSAGE)
      }
    }

    const catalog: EngineModelCatalog = {
      engine: 'trae',
      defaultModel,
      models: dedupeModels(models)
    }
    if (catalog.models.length > 0) cachedTraeCatalog = catalog
    return catalog
  } finally {
    await client.closeAndWait()
  }
}

export function resolveTraeReasoning(
  model: string | null,
  preferences: readonly (TurnReasoning | null | undefined)[]
): { model: string | null; effort?: string } {
  if (!preferences.some(Boolean)) return { model }

  const catalog = loadTraeModelCatalog()
  const effectiveModel = model ?? catalog.defaultModel
  const levels = catalog.models.find((option) => option.id === effectiveModel)?.reasoningLevels
  const reasoning = preferences.find(
    (preference) =>
      preference && preference.model === effectiveModel && levels?.includes(preference.effort)
  )
  return reasoning ? { model: reasoning.model, effort: reasoning.effort } : { model }
}
