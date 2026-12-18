import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  configuredEngineExecutable,
  type AgentPermissionMode,
  type EngineCliSettings
} from '@cowoo/shared'
import { splitCliArgs } from './cli-arg-parser.js'
import { buildCodexLaunchArgs } from './codex/codex-launch-args.js'
import { JsonRpcStdioClient } from './jsonrpc-stdio-client.js'
import { resolveCliExecutable } from './resolve-cli-executable.js'

interface CodexPolicy {
  model?: string
  approvalPolicy?: string
  sandboxMode?: string
  approvalsReviewer?: string
}

export interface CodexConfigDefaults {
  readonly model: string | null
  readonly permissionMode: AgentPermissionMode | null
}

export interface ReadCodexConfigOptions {
  readonly executablePath?: string | null
  readonly cwd?: string | null
  readonly homeDir?: string
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

function parseTomlScalar(raw: string): string | undefined {
  const trimmed = raw.trim()
  const quoted = /^["']([^"']*)["']/.exec(trimmed)
  if (quoted) return quoted[1]
  const value = trimmed.split(/\s+#/, 1)[0]?.trim()
  return value || undefined
}

function parseCodexConfigToml(text: string): {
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
      key !== 'model' &&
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
    if (key === 'model') target.model = value
    else if (key === 'approval_policy') target.approvalPolicy = value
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
    if (key === 'model') policy.model = value
    else if (key === 'approval_policy') policy.approvalPolicy = value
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
    } else if (flag === '--model' || flag === '-m') {
      const parsed = nextValue(index, token)
      if (parsed.value) policy.model = parsed.value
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

export function readCodexFileConfig(
  settings: EngineCliSettings,
  homeDir: string
): CodexConfigDefaults {
  const dir = settings.env['CODEX_HOME'] ?? process.env['CODEX_HOME'] ?? join(homeDir, '.codex')
  const file = join(dir, 'config.toml')
  let config: { base: CodexPolicy; profiles: Map<string, CodexPolicy> } | undefined
  try {
    if (existsSync(file)) config = parseCodexConfigToml(readFileSync(file, 'utf8'))
  } catch {
    config = undefined
  }
  const cli = parseCodexCliPolicy(settings.extraArgs)
  const policy: CodexPolicy = {
    ...config?.base,
    ...(cli.profile ? config?.profiles.get(cli.profile) : undefined),
    ...cli.policy
  }
  return {
    model: policy.model ?? null,
    permissionMode: codexPolicyToPermission(policy)
  }
}

export function parseCodexConfigRead(config: Record<string, unknown>): CodexConfigDefaults {
  const model = typeof config['model'] === 'string' ? config['model'].trim() : ''
  const approvalPolicy = config['approval_policy']
  const reviewer = config['approvals_reviewer']
  return {
    model: model || null,
    permissionMode: codexPolicyToPermission({
      ...(typeof approvalPolicy === 'string' ? { approvalPolicy } : {}),
      ...(typeof config['sandbox_mode'] === 'string'
        ? { sandboxMode: config['sandbox_mode'] }
        : {}),
      ...(typeof reviewer === 'string' ? { approvalsReviewer: reviewer } : {})
    })
  }
}

export async function readCodexConfigViaAppServer(
  settings: EngineCliSettings,
  options: ReadCodexConfigOptions = {}
): Promise<CodexConfigDefaults> {
  const executable =
    options.executablePath === null
      ? null
      : options.executablePath ||
        (await resolveCliExecutable(
          'codex',
          configuredEngineExecutable(settings),
          settings.env
        ).catch(() => null))
  if (!executable) throw new Error('Codex executable not found.')
  const client = new JsonRpcStdioClient(
    executable,
    buildCodexLaunchArgs({ extraArgs: splitCliArgs(settings.extraArgs) }),
    { cwd: options.cwd ?? options.homeDir ?? homedir(), env: settings.env }
  )
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 10_000)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  try {
    await client.request(
      'initialize',
      {
        clientInfo: { name: 'cowoo', title: 'Cowoo', version: '0.0.1' },
        capabilities: { experimentalApi: true }
      },
      signal
    )
    client.notify('initialized')
    const response = await client.request<{ config?: Record<string, unknown> }>(
      'config/read',
      { includeLayers: false, ...(options.cwd ? { cwd: options.cwd } : {}) },
      signal
    )
    if (!response?.config) throw new Error('Codex did not return config/read config.')
    return parseCodexConfigRead(response.config)
  } finally {
    client.close()
  }
}
