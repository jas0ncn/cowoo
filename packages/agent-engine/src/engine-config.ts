import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  EngineCliSettingsSchema,
  defaultAgentPermission,
  type AgentPermissionMode,
  type EngineCliSettings,
  type EngineKind
} from '@cowoo/shared'
import { splitCliArgs } from './cli-arg-parser.js'
import { parseClaudeSettingsModels } from './claude-code/claude-models.js'
import {
  readCodexConfigViaAppServer,
  readCodexFileConfig,
  type CodexConfigDefaults
} from './codex-config.js'

export interface EngineConfigDefaults {
  readonly model: string | null
  readonly permissionMode: AgentPermissionMode | null
}

export interface ReadEngineConfigOptions {
  readonly executablePath?: string | null
  readonly cwd?: string | null
  readonly homeDir?: string
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

function claudeModeToPermission(mode: string | undefined): AgentPermissionMode | null {
  if (!mode) return null
  if (mode === 'bypassPermissions' || mode === 'bypass') return 'full-access'
  if (mode === 'acceptEdits' || mode === 'accept-edits') return 'accept-edits'
  if (mode === 'auto') return 'auto'
  if (mode === 'default' || mode === 'plan' || mode === 'dontAsk') return 'ask'
  return null
}

function readClaudeConfig(settings: EngineCliSettings, homeDir: string): EngineConfigDefaults {
  const dir =
    settings.env['CLAUDE_CONFIG_DIR'] ??
    process.env['CLAUDE_CONFIG_DIR'] ??
    join(homeDir, '.claude')
  let raw: Record<string, unknown> = {}
  try {
    const file = join(dir, 'settings.json')
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        raw = parsed as Record<string, unknown>
      }
    }
  } catch {
    raw = {}
  }
  const catalog = parseClaudeSettingsModels(raw)
  let configuredMode: string | undefined
  const permissions = raw['permissions']
  if (permissions && typeof permissions === 'object' && !Array.isArray(permissions)) {
    const mode = (permissions as Record<string, unknown>)['defaultMode']
    if (typeof mode === 'string') configuredMode = mode
  }
  if (!configuredMode && typeof raw['defaultMode'] === 'string') {
    configuredMode = raw['defaultMode']
  }
  const tokens = splitCliArgs(settings.extraArgs)
  let cliMode: string | undefined
  let cliModel: string | undefined
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!
    if (token === '--dangerously-skip-permissions') {
      return { model: cliModel ?? catalog.defaultModel, permissionMode: 'full-access' }
    }
    const equals = token.indexOf('=')
    const flag = equals > 0 ? token.slice(0, equals) : token
    if (flag === '--model' || flag === '-m') {
      cliModel = equals > 0 ? token.slice(equals + 1) : tokens[index + 1]
      if (equals < 0) index += 1
      continue
    }
    if (flag !== '--permission-mode') continue
    cliMode = equals > 0 ? token.slice(equals + 1) : tokens[index + 1]
    if (equals < 0) index += 1
  }
  return {
    model: cliModel ?? catalog.defaultModel,
    permissionMode: claudeModeToPermission(cliMode ?? configuredMode)
  }
}

function readGenericConfig(settings: EngineCliSettings): EngineConfigDefaults {
  const tokens = splitCliArgs(settings.extraArgs)
  let model: string | null = null
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!
    const equals = token.indexOf('=')
    const flag = equals > 0 ? token.slice(0, equals) : token
    if (flag !== '--model' && flag !== '-m') continue
    const value = equals > 0 ? token.slice(equals + 1) : tokens[index + 1]
    if (value) model = value
    if (equals < 0) index += 1
  }
  if (
    tokens.some(
      (token) =>
        token === '--dangerously-skip-permissions' ||
        token === '--dangerously-bypass-approvals-and-sandbox' ||
        token === '--yolo'
    )
  ) {
    return { model, permissionMode: 'full-access' }
  }
  if (tokens.includes('--full-auto')) return { model, permissionMode: 'auto' }
  return { model, permissionMode: null }
}

/** Read effective defaults from the engine's own config resolver, falling back to local files. */
export async function readEngineConfig(
  engine: EngineKind,
  settings?: EngineCliSettings,
  options: ReadEngineConfigOptions = {}
): Promise<EngineConfigDefaults> {
  const resolvedSettings: EngineCliSettings = settings ?? EngineCliSettingsSchema.parse({})
  const homeDir = options.homeDir ?? homedir()
  if (engine === 'codex') {
    try {
      return await readCodexConfigViaAppServer(resolvedSettings, { ...options, homeDir })
    } catch {
      return readCodexFileConfig(resolvedSettings, homeDir)
    }
  }
  if (engine === 'claude') return readClaudeConfig(resolvedSettings, homeDir)
  return readGenericConfig(resolvedSettings)
}

export async function resolveEngineDefaults(
  engine: EngineKind,
  settings?: EngineCliSettings,
  options: ReadEngineConfigOptions = {}
): Promise<{
  readonly model: string | null
  readonly permissionMode: AgentPermissionMode
}> {
  const native = await readEngineConfig(engine, settings, options)
  return {
    model: native.model,
    permissionMode: defaultAgentPermission(
      engine,
      settings?.autoApprove ?? true,
      native.permissionMode
    )
  }
}

export function readEngineNativeDefaultPermission(
  engine: EngineKind,
  settings: EngineCliSettings,
  homeDir = homedir()
): AgentPermissionMode | null {
  if (engine === 'codex') {
    return (readCodexFileConfig(settings, homeDir) as CodexConfigDefaults).permissionMode
  }
  if (engine === 'claude') return readClaudeConfig(settings, homeDir).permissionMode
  return readGenericConfig(settings).permissionMode
}

export function resolveEngineDefaultPermission(
  engine: EngineKind,
  settings?: EngineCliSettings,
  homeDir = homedir()
): AgentPermissionMode {
  if (!settings) return defaultAgentPermission(engine, true)
  const native = readEngineNativeDefaultPermission(engine, settings, homeDir)
  return defaultAgentPermission(engine, settings.autoApprove, native)
}
