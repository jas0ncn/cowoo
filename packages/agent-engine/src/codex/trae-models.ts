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
import { traeConfigArgs } from '../trae-cli-args.js'
import { parseCodexConfigModels } from './codex-models.js'

const AUTH_ERROR_MESSAGE = 'Sign in to TRAE CLI with `traecli login` to view available models.'

let cachedTraeCatalog: EngineModelCatalog | null = null

export function resetTraeModelCache(): void {
  cachedTraeCatalog = null
}

export function loadTraeModelCatalog(homeDir = homedir()): EngineModelCatalog {
  const dir = process.env.TRAE_HOME ?? join(homeDir, '.trae')
  try {
    const config = join(dir, 'traecli.toml')
    const configText = existsSync(config) ? readFileSync(config, 'utf8') : ''
    const parsed = parseCodexConfigModels(configText, (file) => {
      const target = resolve(dir, file)
      return existsSync(target) ? readFileSync(target, 'utf8') : null
    })
    if (parsed.models.length > 0) {
      return { ...parsed, engine: 'trae' }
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
        data?: Array<{
          model: string
          displayName?: string
          description?: string
          hidden?: boolean
          isDefault?: boolean
          supportedReasoningEfforts?: Array<{ reasoningEffort: string }>
          defaultReasoningEffort?: string
        }>
        nextCursor?: string | null
      }
      for (const item of page?.data ?? []) {
        if (item.hidden || !item.model) continue
        if (item.isDefault) defaultModel = item.model
        const reasoningLevels = (item.supportedReasoningEfforts ?? [])
          .map((level) => level.reasoningEffort)
          .filter(Boolean)
        models.push({
          id: item.model,
          label: item.displayName || item.model,
          ...(item.description && { description: item.description }),
          ...(reasoningLevels.length > 0 && {
            reasoningLevels,
            ...(item.defaultReasoningEffort && {
              defaultReasoning: item.defaultReasoningEffort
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

    const catalog: EngineModelCatalog = { engine: 'trae', defaultModel, models }
    if (models.length > 0) cachedTraeCatalog = catalog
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
