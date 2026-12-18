import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  defaultAgentPermission,
  type AgentPermissionMode,
  type EngineCliSettings,
  type EngineKind
} from '@cowoo/shared'
import { splitCliArgs } from './cli-arg-parser.js'

interface CodexPolicy {
  approvalPolicy?: string
  sandboxMode?: string
  approvalsReviewer?: string
}

function parseTomlScalar(raw: string): string | undefined {
  const trimmed = raw.trim()
  const quoted = /^["']([^"']*)["']/.exec(trimmed)
  if (quoted) return quoted[1]
  const value = trimmed.split(/\s+#/, 1)[0]?.trim()
  return value || undefined
}

function parseCodexPolicyToml(text: string): {
  base: CodexPolicy
  profiles: Map<string, CodexPolicy>
} {
  const base: CodexPolicy = {}
  const profiles = new Map<string, CodexPolicy>()
  let section = ''
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const header = /^\[([^\]]+)\]$/.exec(trimmed)
    if (header) {
      section = header[1]!.trim()
      continue
    }
    const entry = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(trimmed)
    if (!entry) continue
    const key = entry[1]!
    if (
      key !== 'approval_policy' &&
      key !== 'sandbox_mode' &&
      key !== 'approvals_reviewer' &&
      key !== 'approvalsReviewer'
    ) {
      continue
    }
    const value = parseTomlScalar(entry[2]!)
    if (!value) continue
    let target: CodexPolicy | undefined
    if (section === '') {
      target = base
    } else if (section.startsWith('profiles.')) {
      const profile = section.slice('profiles.'.length)
      if (!profile || profile.includes('.')) continue
      target = profiles.get(profile)
      if (!target) {
        target = {}
        profiles.set(profile, target)
      }
    }
    if (!target) continue
    if (key === 'approval_policy') target.approvalPolicy = value
    else if (key === 'sandbox_mode') target.sandboxMode = value
    else target.approvalsReviewer = value
  }
  return { base, profiles }
}

function parseCodexCliPolicy(extraArgs: string): {
  profile?: string
  policy: CodexPolicy
} {
  const tokens = splitCliArgs(extraArgs)
  const policy: CodexPolicy = {}
  let profile: string | undefined
  const setConfig = (entry: string) => {
    const separator = entry.indexOf('=')
    if (separator < 1) return
    const key = entry.slice(0, separator).trim()
    const value = parseTomlScalar(entry.slice(separator + 1))
    if (!value) return
    if (key === 'approval_policy') policy.approvalPolicy = value
    else if (key === 'sandbox_mode') policy.sandboxMode = value
    else if (key === 'approvals_reviewer' || key === 'approvalsReviewer')
      policy.approvalsReviewer = value
  }
  const nextValue = (index: number, token: string): { value?: string; next: number } => {
    const equals = token.indexOf('=')
    if (equals > 0) return { value: token.slice(equals + 1), next: index }
    return { value: tokens[index + 1], next: index + 1 }
  }
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!
    const [flag] = token.split('=', 1)
    if (flag === '--yolo' || flag === '--dangerously-bypass-approvals-and-sandbox') {
      policy.approvalPolicy = 'never'
      policy.sandboxMode = 'danger-full-access'
    } else if (flag === '--full-auto') {
      policy.approvalPolicy = 'on-request'
      policy.sandboxMode = 'workspace-write'
    } else if (flag === '--profile' || flag === '-p') {
      const parsed = nextValue(index, token)
      profile = parsed.value
      index = parsed.next
    } else if (flag === '--sandbox' || flag === '-s') {
      const parsed = nextValue(index, token)
      if (parsed.value) policy.sandboxMode = parsed.value
      index = parsed.next
    } else if (flag === '--ask-for-approval' || flag === '-a') {
      const parsed = nextValue(index, token)
      if (parsed.value) policy.approvalPolicy = parsed.value
      index = parsed.next
    } else if (flag === '--config' || flag === '-c') {
      const parsed = nextValue(index, token)
      if (parsed.value) setConfig(parsed.value)
      index = parsed.next
    }
  }
  return { ...(profile && { profile }), policy }
}

function codexPolicyToPermission(policy: CodexPolicy): AgentPermissionMode | null {
  if (!policy.approvalPolicy && !policy.sandboxMode && !policy.approvalsReviewer) return null
  if (policy.sandboxMode === 'danger-full-access') return 'full-access'
  if (policy.sandboxMode === 'workspace-write') return 'auto'
  if (policy.approvalsReviewer === 'auto_review') return 'auto'
  if (policy.sandboxMode === 'read-only') return 'ask'
  if (policy.approvalPolicy === 'never') return 'full-access'
  if (policy.approvalPolicy) return 'ask'
  return null
}

function readCodexNativeDefault(
  settings: EngineCliSettings,
  homeDir: string
): AgentPermissionMode | null {
  const dir = settings.env['CODEX_HOME'] ?? process.env['CODEX_HOME'] ?? join(homeDir, '.codex')
  const file = join(dir, 'config.toml')
  let config: { base: CodexPolicy; profiles: Map<string, CodexPolicy> } | undefined
  try {
    if (existsSync(file)) config = parseCodexPolicyToml(readFileSync(file, 'utf8'))
  } catch {
    config = undefined
  }
  const cli = parseCodexCliPolicy(settings.extraArgs)
  const policy: CodexPolicy = {
    ...config?.base,
    ...(cli.profile ? config?.profiles.get(cli.profile) : undefined),
    ...cli.policy
  }
  return codexPolicyToPermission(policy)
}

function claudeModeToPermission(mode: string | undefined): AgentPermissionMode | null {
  if (!mode) return null
  if (mode === 'bypassPermissions' || mode === 'bypass') return 'full-access'
  if (mode === 'acceptEdits' || mode === 'accept-edits') return 'accept-edits'
  if (mode === 'auto') return 'auto'
  if (mode === 'default' || mode === 'plan' || mode === 'dontAsk') return 'ask'
  return null
}

function readClaudeNativeDefault(
  settings: EngineCliSettings,
  homeDir: string
): AgentPermissionMode | null {
  const dir =
    settings.env['CLAUDE_CONFIG_DIR'] ??
    process.env['CLAUDE_CONFIG_DIR'] ??
    join(homeDir, '.claude')
  let configuredMode: string | undefined
  try {
    const file = join(dir, 'settings.json')
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
        permissions?: { defaultMode?: unknown }
        defaultMode?: unknown
      }
      const mode = parsed.permissions?.defaultMode ?? parsed.defaultMode
      if (typeof mode === 'string') configuredMode = mode
    }
  } catch {
    configuredMode = undefined
  }
  const tokens = splitCliArgs(settings.extraArgs)
  let cliMode: string | undefined
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!
    if (token === '--dangerously-skip-permissions') return 'full-access'
    const equals = token.indexOf('=')
    const flag = equals > 0 ? token.slice(0, equals) : token
    if (flag !== '--permission-mode') continue
    cliMode = equals > 0 ? token.slice(equals + 1) : tokens[index + 1]
    if (equals < 0) index += 1
  }
  return claudeModeToPermission(cliMode ?? configuredMode)
}

function readGenericNativeDefault(settings: EngineCliSettings): AgentPermissionMode | null {
  const tokens = splitCliArgs(settings.extraArgs)
  if (
    tokens.some(
      (token) =>
        token === '--dangerously-skip-permissions' ||
        token === '--dangerously-bypass-approvals-and-sandbox' ||
        token === '--yolo'
    )
  ) {
    return 'full-access'
  }
  if (tokens.includes('--full-auto')) return 'auto'
  return null
}

export function readEngineNativeDefaultPermission(
  engine: EngineKind,
  settings: EngineCliSettings,
  homeDir = homedir()
): AgentPermissionMode | null {
  if (engine === 'codex') return readCodexNativeDefault(settings, homeDir)
  if (engine === 'claude') return readClaudeNativeDefault(settings, homeDir)
  return readGenericNativeDefault(settings)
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
