import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { query } from '@anthropic-ai/claude-agent-sdk'
import type { EngineCliSettings, EngineModelCatalog, EngineModelOption } from '@cowoo/shared'
import { buildClaudeIsolationEnv } from '../engine-image-blocks.js'
import { dedupeModels, parsePositiveInt } from '../model-options.js'

export function parseClaudeSettingsModels(raw: Record<string, unknown>): EngineModelCatalog {
  const collected: EngineModelOption[] = []
  const env =
    typeof raw['env'] === 'object' && raw['env'] !== null
      ? (raw['env'] as Record<string, unknown>)
      : {}
  const maxContextTokens = parsePositiveInt(env['CLAUDE_CODE_MAX_CONTEXT_TOKENS'])

  const modelPicker =
    typeof raw['modelPicker'] === 'object' && raw['modelPicker'] !== null
      ? (raw['modelPicker'] as Record<string, unknown>)
      : null
  if (Array.isArray(modelPicker?.['options'])) {
    for (const item of modelPicker['options'] as Array<Record<string, unknown>>) {
      if (typeof item?.['model'] === 'string') {
        collected.push({
          id: item['model'],
          label: typeof item['label'] === 'string' ? item['label'] : item['model'],
          description: typeof item['description'] === 'string' ? item['description'] : undefined,
          contextWindow: parsePositiveInt(item['contextWindow']) ?? maxContextTokens
        })
      }
    }
  }

  if (Array.isArray(raw['availableModels'])) {
    for (const item of raw['availableModels']) {
      if (typeof item === 'string') {
        collected.push({ id: item, label: item, contextWindow: maxContextTokens })
      }
    }
  }

  if (typeof env['CLAUDE_CODE_MODEL_CAPABILITIES'] === 'string') {
    for (const entry of env['CLAUDE_CODE_MODEL_CAPABILITIES'].split(';')) {
      const id = entry.split('=')[0]?.trim()
      if (id) {
        collected.push({ id, label: id, contextWindow: maxContextTokens })
      }
    }
  }

  const aliasMap: Record<string, string | undefined> = {
    sonnet:
      typeof env['ANTHROPIC_DEFAULT_SONNET_MODEL'] === 'string'
        ? env['ANTHROPIC_DEFAULT_SONNET_MODEL']
        : undefined,
    opus:
      typeof env['ANTHROPIC_DEFAULT_OPUS_MODEL'] === 'string'
        ? env['ANTHROPIC_DEFAULT_OPUS_MODEL']
        : undefined,
    haiku:
      typeof env['ANTHROPIC_DEFAULT_HAIKU_MODEL'] === 'string'
        ? env['ANTHROPIC_DEFAULT_HAIKU_MODEL']
        : undefined
  }

  for (const val of Object.values(aliasMap)) {
    if (val) {
      collected.push({ id: val, label: val, contextWindow: maxContextTokens })
    }
  }

  const configured = typeof raw['model'] === 'string' ? raw['model'].trim() : null
  const resolvedDefault =
    configured && aliasMap[configured.toLowerCase()]
      ? aliasMap[configured.toLowerCase()]!
      : configured

  if (collected.length === 0) {
    collected.push(
      { id: 'sonnet', label: 'Claude Sonnet (Default)' },
      { id: 'opus', label: 'Claude Opus' },
      { id: 'haiku', label: 'Claude Haiku' }
    )
  }

  return {
    engine: 'claude',
    defaultModel: resolvedDefault,
    models: dedupeModels(collected)
  }
}

export function loadClaudeModelCatalog(homeDir: string): EngineModelCatalog {
  let claude: EngineModelCatalog = { engine: 'claude', defaultModel: null, models: [] }
  const claudeSettingsPath = join(homeDir, '.claude', 'settings.json')
  if (existsSync(claudeSettingsPath)) {
    try {
      claude = parseClaudeSettingsModels(
        JSON.parse(readFileSync(claudeSettingsPath, 'utf8')) as Record<string, unknown>
      )
    } catch {
      claude = parseClaudeSettingsModels({})
    }
  } else {
    claude = parseClaudeSettingsModels({})
  }

  return claude
}

export async function refreshClaudeModels(
  executable: string,
  settings: EngineCliSettings
): Promise<EngineModelCatalog> {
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
      engine: 'claude',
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
