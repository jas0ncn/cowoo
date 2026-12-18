import { homedir } from 'node:os'
import { engineProcessEnvironment } from '../engine-executable-command.js'
import type { EngineCliSettings, EngineModelCatalog, EngineModelOption } from '@cowoo/shared'
import { z } from 'zod'
import { PiRpcClient } from './pi-rpc-client.js'

export const PI_RPC_ARGS = ['--mode', 'rpc', '--no-extensions', '--no-approve'] as const

const PI_THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const

const ModelSchema = z.object({
  provider: z
    .string()
    .min(1)
    .regex(/^[^/]+$/),
  id: z.string().min(1),
  name: z.string().optional(),
  reasoning: z.boolean().optional(),
  thinkingLevelMap: z.record(z.string(), z.union([z.string(), z.null()])).optional(),
  contextWindow: z.number().int().positive().optional()
})

function toCowooPiLevel(level: string): string {
  return level === 'off' ? 'none' : level
}

export function piReasoningLevels(model: {
  readonly reasoning?: boolean
  readonly thinkingLevelMap?: Readonly<Record<string, string | null>>
}): string[] {
  if (!model.reasoning) return []
  return PI_THINKING_LEVELS.flatMap((level) => {
    const mapped = model.thinkingLevelMap?.[level]
    if (mapped === null) return []
    if ((level === 'xhigh' || level === 'max') && mapped === undefined) return []
    return [toCowooPiLevel(level)]
  })
}

export async function refreshPiModels(
  executable: string,
  settings: EngineCliSettings
): Promise<EngineModelCatalog> {
  const options = { cwd: homedir(), env: engineProcessEnvironment(settings.env) }
  const rpc = new PiRpcClient(executable, [...PI_RPC_ARGS, '--no-session', '--no-mcp'], options)

  try {
    const { models } = z
      .object({ models: z.array(ModelSchema) })
      .parse(await rpc.request('get_available_models'))
    const state = z
      .object({ model: ModelSchema.nullish(), thinkingLevel: z.string().optional() })
      .parse(await rpc.request('get_state'))
    const defaultModel = state.model ? `${state.model.provider}/${state.model.id}` : null
    const entries = new Map<string, EngineModelOption>(
      models.map((option) => {
        const id = `${option.provider}/${option.id}`
        const levels = piReasoningLevels(option)
        return [
          id,
          {
            id,
            label: `${option.name || option.id} (${option.provider})`,
            ...(levels.length > 0 ? { reasoningLevels: levels } : {}),
            ...(option.contextWindow ? { contextWindow: option.contextWindow } : {})
          }
        ]
      })
    )
    if (defaultModel && state.thinkingLevel) {
      const defaultEntry = entries.get(defaultModel)
      const mapped = toCowooPiLevel(state.thinkingLevel)
      if (defaultEntry?.reasoningLevels?.includes(mapped)) defaultEntry.defaultReasoning = mapped
    }

    return {
      engine: 'pi',
      defaultModel: defaultModel && entries.has(defaultModel) ? defaultModel : null,
      models: [...entries.values()]
    }
  } finally {
    await rpc.close()
  }
}

export async function configurePiModel(
  rpc: PiRpcClient,
  model: string | null | undefined,
  effort?: string
): Promise<void> {
  if (model) {
    const separator = model.indexOf('/')
    if (separator < 1 || separator === model.length - 1) {
      throw new Error('Select a provider-qualified Pi model from the refreshed catalog.')
    }

    await rpc.request('set_model', {
      provider: model.slice(0, separator),
      modelId: model.slice(separator + 1)
    })
  }

  if (effort) {
    const level = effort === 'none' ? 'off' : effort
    const { levels } = z
      .object({ levels: z.array(z.string()) })
      .parse(await rpc.request('get_available_thinking_levels'))
    if (!levels.includes(level))
      throw new Error('The selected Pi model does not support this thinking level.')

    await rpc.request('set_thinking_level', { level })
  }
}
