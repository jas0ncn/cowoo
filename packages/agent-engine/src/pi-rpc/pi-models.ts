import { homedir } from 'node:os'
import { engineProcessEnvironment } from '../engine-executable-command.js'
import type { EngineCliSettings, EngineModelCatalog } from '@cowoo/shared'
import { z } from 'zod'
import { PiRpcClient } from './pi-rpc-client.js'

export const PI_RPC_ARGS = ['--mode', 'rpc', '--no-extensions', '--no-approve'] as const

const ModelSchema = z.object({
  provider: z
    .string()
    .min(1)
    .regex(/^[^/]+$/),
  id: z.string().min(1),
  name: z.string().optional(),
  contextWindow: z.number().int().positive().optional()
})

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
    const { model } = z
      .object({ model: ModelSchema.nullish() })
      .parse(await rpc.request('get_state'))
    const defaultModel = model ? `${model.provider}/${model.id}` : null
    const entries = new Map(
      models.map((option) => {
        const id = `${option.provider}/${option.id}`
        return [
          id,
          {
            id,
            label: `${option.name || option.id} (${option.provider})`,
            contextWindow: option.contextWindow
          }
        ]
      })
    )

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
    const { levels } = z
      .object({ levels: z.array(z.string()) })
      .parse(await rpc.request('get_available_thinking_levels'))
    if (!levels.includes(effort))
      throw new Error('The selected Pi model does not support this thinking level.')

    await rpc.request('set_thinking_level', { level: effort })
  }
}
