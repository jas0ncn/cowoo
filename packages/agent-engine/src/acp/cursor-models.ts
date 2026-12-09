import { execFile } from 'node:child_process'
import { promisify, stripVTControlCharacters } from 'node:util'
import type { EngineCliSettings, EngineModelCatalog, EngineModelOption } from '@cowoo/shared'
import { splitCliArgs } from '../cli-arg-parser.js'
import { engineExecutableCommand } from '../engine-executable-command.js'
import { dedupeModels } from '../model-options.js'

const execFileAsync = promisify(execFile)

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

export async function refreshCursorModels(
  executable: string,
  settings: EngineCliSettings
): Promise<EngineModelCatalog> {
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
