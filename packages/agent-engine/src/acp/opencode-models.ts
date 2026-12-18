import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { z } from 'zod'
import type { EngineCliSettings, EngineModelCatalog, EngineModelOption } from '@cowoo/shared'
import { splitCliArgs } from '../cli-arg-parser.js'
import { engineExecutableCommand, engineProcessEnvironment } from '../engine-executable-command.js'
import { dedupeModels } from '../model-options.js'

const execFileAsync = promisify(execFile)

const OPENCODE_REASONING_LEVELS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra'
] as const

const OpenCodeApiModelSchema = z
  .object({
    id: z.string().min(1),
    modelID: z.string().min(1).optional(),
    providerID: z.string().min(1),
    name: z.string().optional(),
    limit: z.object({ context: z.number().int().positive().optional() }).partial().optional(),
    variants: z.array(z.object({ id: z.string().min(1) }).partial()).optional()
  })
  .partial({ variants: true })

const OpenCodeApiResponseSchema = z.union([
  z.object({ data: z.array(OpenCodeApiModelSchema) }).partial(),
  z.array(OpenCodeApiModelSchema)
])

export function parseOpenCodeModels(stdout: string): EngineModelCatalog {
  const models: EngineModelOption[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const id = line.trim()
    if (!/^\S+\/\S+$/.test(id)) continue
    models.push({ id, label: id })
  }
  return { engine: 'opencode', defaultModel: null, models: dedupeModels(models) }
}

export function parseOpenCodeApiModels(stdout: string): EngineModelCatalog {
  const parsed = OpenCodeApiResponseSchema.parse(JSON.parse(stdout))
  const entries = Array.isArray(parsed) ? parsed : (parsed.data ?? [])
  const models: EngineModelOption[] = entries.map((model) => {
    const id = `${model.providerID}/${model.modelID ?? model.id}`
    const variantIds = new Set((model.variants ?? []).flatMap((item) => (item.id ? [item.id] : [])))
    const reasoningLevels = OPENCODE_REASONING_LEVELS.filter((level) => variantIds.has(level))
    return {
      id,
      label: model.name?.trim() || id,
      ...(model.limit?.context ? { contextWindow: model.limit.context } : {}),
      ...(reasoningLevels.length > 0 ? { reasoningLevels: [...reasoningLevels] } : {})
    }
  })
  return { engine: 'opencode', defaultModel: null, models: dedupeModels(models) }
}

export async function refreshOpenCodeModels(
  executable: string,
  settings: EngineCliSettings,
  nodeExecutable?: string
): Promise<EngineModelCatalog> {
  const env = engineProcessEnvironment(settings.env, nodeExecutable)
  const extraArgs = splitCliArgs(settings.extraArgs)
  try {
    const { command, args } = engineExecutableCommand(
      executable,
      [...extraArgs, 'api', 'GET', '/api/model'],
      nodeExecutable
    )
    const { stdout } = await execFileAsync(command, args, {
      timeout: 30_000,
      maxBuffer: 16 * 1024 * 1024,
      env
    })
    return parseOpenCodeApiModels(stdout)
  } catch {
    const { command, args } = engineExecutableCommand(
      executable,
      [...extraArgs, 'models'],
      nodeExecutable
    )
    const { stdout } = await execFileAsync(command, args, {
      timeout: 30_000,
      maxBuffer: 16 * 1024 * 1024,
      env
    })
    return parseOpenCodeModels(stdout)
  }
}
