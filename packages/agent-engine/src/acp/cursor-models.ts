import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { promisify, stripVTControlCharacters } from 'node:util'
import {
  enginePreset,
  type EngineCliSettings,
  type EngineModelCatalog,
  type EngineModelOption
} from '@cowoo/shared'
import { z } from 'zod'
import { splitCliArgs } from '../cli-arg-parser.js'
import { engineExecutableCommand, engineProcessEnvironment } from '../engine-executable-command.js'
import { JsonRpcStdioClient } from '../jsonrpc-stdio-client.js'
import { dedupeModels } from '../model-options.js'
import {
  acpEffortLevels,
  acpThoughtLevelOptionFrom,
  type AcpConfigOption
} from './acp-session-options.js'

const execFileAsync = promisify(execFile)

const CursorChoiceSchema = z.object({
  value: z.string().min(1),
  name: z.string().optional(),
  description: z.string().optional()
})

const CursorConfigOptionSchema = z.object({
  id: z.string().min(1),
  category: z.string().optional(),
  type: z.string().optional(),
  currentValue: z.string().optional(),
  options: z
    .array(
      z.union([
        CursorChoiceSchema,
        z.object({ group: z.string(), options: z.array(CursorChoiceSchema) })
      ])
    )
    .optional()
})

const CursorAvailableModelsSchema = z.object({
  models: z
    .array(
      z.object({
        value: z.string().min(1),
        name: z.string().optional(),
        configOptions: z.array(CursorConfigOptionSchema).nullish()
      })
    )
    .min(1)
})

function parseCursorModels(stdout: string): EngineModelCatalog {
  const lines = stripVTControlCharacters(stdout)
    .split(/\r?\n/)
    .map((line) => line.trim())
  const models: EngineModelOption[] = []
  let current: string | undefined
  let fallback: string | undefined
  const start = lines.findIndex((line) => /^Available models:?$/i.test(line))
  if (start < 0 && !lines.includes('No models available for this account.')) {
    throw new Error('Cursor CLI did not return a model list.')
  }

  for (const line of start < 0 ? [] : lines.slice(start + 1)) {
    if (line.startsWith('Tip:')) break
    const status = line.match(/ \((current|default|current, default|default, current)\)$/i)
    const row = status ? line.slice(0, status.index) : line
    const match = row.match(/^(\S+)(?:\s+-\s+(.+))?$/)
    if (!match?.[1]) continue
    const [, id, label] = match
    models.push({ id, label: label ?? id })
    if (status?.[1]?.toLowerCase().includes('current')) current = id
    if (status?.[1]?.toLowerCase().includes('default')) fallback = id
  }
  return {
    engine: 'cursor',
    defaultModel: current ?? fallback ?? null,
    models: dedupeModels(models)
  }
}

async function readCursorAcpCatalog(
  executable: string,
  settings: EngineCliSettings
): Promise<EngineModelCatalog> {
  const env = Object.fromEntries(
    Object.entries(engineProcessEnvironment(settings.env)).flatMap(([key, value]) =>
      value === undefined ? [] : [[key, value] as const]
    )
  )
  const client = new JsonRpcStdioClient(
    executable,
    [...enginePreset('cursor').args, ...splitCliArgs(settings.extraArgs)],
    { cwd: homedir(), env }
  )
  const signal = AbortSignal.timeout(15_000)
  try {
    await client.request(
      'initialize',
      {
        protocolVersion: 1,
        clientInfo: { name: 'cowoo', version: '0.0.1' },
        clientCapabilities: { _meta: { parameterizedModelPicker: true } }
      },
      signal
    )
    let raw: unknown
    for (const method of ['_cursor/list_available_models', 'cursor/list_available_models']) {
      try {
        raw = await client.request(method, {}, signal)
        break
      } catch {
        raw = undefined
      }
    }
    const parsed = CursorAvailableModelsSchema.parse(raw)
    const models: EngineModelOption[] = parsed.models.map((model) => {
      const thought = acpThoughtLevelOptionFrom(
        model.configOptions as AcpConfigOption[] | undefined
      )
      const levels = acpEffortLevels(thought)
      const defaultEffort =
        thought?.currentValue && levels.includes(thought.currentValue)
          ? thought.currentValue
          : undefined
      return {
        id: model.value,
        label: model.name?.trim() || model.value,
        ...(levels.length > 0
          ? {
              reasoningLevels: levels,
              ...(defaultEffort ? { defaultReasoning: defaultEffort } : {})
            }
          : {})
      }
    })
    return { engine: 'cursor', defaultModel: null, models: dedupeModels(models) }
  } finally {
    client.close()
  }
}

export async function refreshCursorModels(
  executable: string,
  settings: EngineCliSettings
): Promise<EngineModelCatalog> {
  try {
    return await readCursorAcpCatalog(executable, settings)
  } catch {
    // Older Cursor CLIs do not expose the session-free ACP model extension.
  }
  const { command, args } = engineExecutableCommand(executable, [
    ...splitCliArgs(settings.extraArgs),
    'models'
  ])
  const { stdout } = await execFileAsync(command, args, {
    timeout: 15_000,
    env: { ...process.env, ...settings.env }
  }).catch((error: { stderr?: string; killed?: boolean }) => {
    if (/authentication required/i.test(error.stderr ?? ''))
      throw new Error('Sign in to Cursor CLI with `agent login` to view available models.')
    if (error.killed) throw new Error('Cursor CLI timed out while listing models.')
    throw new Error(
      'Cursor CLI could not list models. Check the configured executable and arguments.'
    )
  })
  return parseCursorModels(stdout)
}
