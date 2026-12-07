import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { promisify } from 'node:util'
import { query } from '@anthropic-ai/claude-agent-sdk'
import type {
  EngineCliSettings,
  EngineKind,
  EngineModelCatalog,
  EngineModelOption
} from '@cowoo/shared'
import { buildClaudeIsolationEnv } from './engine-image-blocks.js'
import { parseAgyModelsOutput } from './engine-model-catalog.js'
import { JsonRpcStdioClient } from './jsonrpc-stdio-client.js'
import { resolveCliExecutable } from './quota/quota-snapshot-helpers.js'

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

export async function refreshEngineModels(
  engine: EngineKind,
  settings: EngineCliSettings
): Promise<EngineModelCatalog> {
  const command = engine === 'antigravity' ? 'agy' : engine
  if (
    engine !== 'codex' &&
    engine !== 'claude' &&
    engine !== 'antigravity' &&
    engine !== 'opencode'
  ) {
    throw new Error('Model discovery is not supported for this engine.')
  }
  const executable = await resolveCliExecutable(command, settings.executableOverride)
  if (!executable) throw new Error(`Executable not found: ${command}`)

  if (engine === 'opencode') {
    const { stdout } = await execFileAsync(executable, ['models', '--verbose', '--refresh'], {
      timeout: 30_000,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, ...settings.env }
    })
    return parseOpenCodeModels(stdout)
  }

  if (engine === 'antigravity') {
    const { stdout } = await execFileAsync(executable, ['models'], {
      timeout: 10_000,
      env: { ...process.env, ...settings.env }
    })
    return parseAgyModelsOutput(stdout)
  }

  if (engine === 'claude') {
    const abortController = new AbortController()
    const timer = setTimeout(() => abortController.abort(), 15_000)
    const session = query({
      prompt: (async function* () {})(),
      options: {
        cwd: homedir(),
        pathToClaudeCodeExecutable: executable,
        env: buildClaudeIsolationEnv(process.env, settings.env),
        abortController
      }
    })
    try {
      const models = await session.supportedModels()
      return {
        engine,
        defaultModel: null,
        models: models.map((model) => ({
          id: model.value,
          label: model.displayName,
          description: model.description,
          ...(model.supportedEffortLevels?.length
            ? { reasoningLevels: model.supportedEffortLevels }
            : {})
        }))
      }
    } finally {
      clearTimeout(timer)
      session.close()
    }
  }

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
    return { engine, defaultModel, models }
  } finally {
    clearTimeout(timer)
    client.close()
  }
}
