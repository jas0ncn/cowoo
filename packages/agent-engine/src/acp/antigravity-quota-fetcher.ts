import { resolveCliExecutable } from '../resolve-cli-executable.js'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { EngineQuotaBucket, EngineQuotaSnapshot } from '@cowoo/shared'
import {
  clampQuotaPercent,
  deriveMostConstrainedWindow,
  makeQuotaError,
  makeQuotaSnapshot,
  SESSION_WINDOW_MINUTES,
  WEEKLY_WINDOW_MINUTES,
  type EngineQuotaFetchContext
} from '../quota-snapshot-helpers.js'

const execFileAsync = promisify(execFile)

const ANTIGRAVITY_MIN_VERSION = '1.1.11'
const ANTIGRAVITY_USAGE_TIMEOUT_MS = 30_000
const ANTIGRAVITY_VERSION_TIMEOUT_MS = 5_000

const unsupportedExecutables = new Set<string>()
const verifiedVersionCache = new Map<string, string>()

export function parseSemverTuple(versionText: string): [number, number, number] | null {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(versionText)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function isVersionAtLeast(actual: string, minimum: string): boolean {
  const a = parseSemverTuple(actual)
  const b = parseSemverTuple(minimum)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) {
    if (a[i]! > b[i]!) return true
    if (a[i]! < b[i]!) return false
  }
  return true
}

function windowMinutesForLabel(windowName: unknown): number {
  if (windowName === '5h') return SESSION_WINDOW_MINUTES
  if (windowName === 'weekly') return WEEKLY_WINDOW_MINUTES
  return 0
}

function parseIsoTimestamp(value: unknown): number | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

function stripDirectionSuffix(label: unknown): string | null {
  if (typeof label !== 'string') return null
  const trimmed = label.trim()
  return trimmed ? trimmed.replace(/\s*\([^)]*\)\s*$/, '').trim() || trimmed : null
}

export function parseAntigravityUsageEnvelope(
  raw: unknown,
  now = Date.now()
): EngineQuotaSnapshot | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  if (record['status'] !== 'SUCCESS') return null
  const command = record['command'] as Record<string, unknown> | undefined
  if (!command || command['name'] !== 'usage') return null
  const data = command['data'] as Record<string, unknown> | undefined
  if (!data || !Array.isArray(data['groups'])) return null

  const buckets: EngineQuotaBucket[] = []
  for (const group of data['groups']) {
    if (!group || typeof group !== 'object') continue
    const groupObj = group as Record<string, unknown>
    const groupName = typeof groupObj['name'] === 'string' ? groupObj['name'].trim() : ''
    if (!groupName || !Array.isArray(groupObj['buckets'])) continue

    const enabled = groupObj['buckets'].filter((b): b is Record<string, unknown> =>
      Boolean(b && typeof b === 'object' && (b as Record<string, unknown>)['disabled'] !== true)
    )
    for (const bucket of enabled) {
      const id = typeof bucket['id'] === 'string' ? bucket['id'] : ''
      const fraction = bucket['remaining_fraction']
      if (!id || typeof fraction !== 'number' || !Number.isFinite(fraction)) continue
      const bucketLabel = stripDirectionSuffix(bucket['name'])
      const label = enabled.length > 1 && bucketLabel ? `${groupName} · ${bucketLabel}` : groupName
      buckets.push({
        id,
        label,
        group: groupName,
        usedPercent: clampQuotaPercent((1 - fraction) * 100),
        windowMinutes: windowMinutesForLabel(bucket['window']),
        resetsAt: parseIsoTimestamp(bucket['reset_time'])
      })
    }
  }

  return makeQuotaSnapshot('antigravity', 'ok', {
    session: deriveMostConstrainedWindow(
      buckets.filter((b) => b.windowMinutes === SESSION_WINDOW_MINUTES),
      SESSION_WINDOW_MINUTES
    ),
    weekly: deriveMostConstrainedWindow(
      buckets.filter((b) => b.windowMinutes === WEEKLY_WINDOW_MINUTES),
      WEEKLY_WINDOW_MINUTES
    ),
    buckets,
    updatedAt: now
  })
}

export function parseAntigravityUsageStdout(
  stdout: string,
  now = Date.now()
): EngineQuotaSnapshot | null {
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    try {
      const parsed = parseAntigravityUsageEnvelope(JSON.parse(trimmed), now)
      if (parsed) return parsed
    } catch {
      continue
    }
  }
  return null
}

function stderrNeedsInteractiveSignIn(stderr: string): boolean {
  const lower = stderr.toLowerCase()
  return (
    lower.includes('sign in') ||
    lower.includes('login') ||
    lower.includes('authenticate') ||
    lower.includes('opening browser')
  )
}

export interface AntigravityQuotaFetcherDeps extends EngineQuotaFetchContext {
  resolveExecutable?: () => Promise<string | null>
  execCli?: (
    executable: string,
    args: readonly string[],
    timeoutMs: number
  ) => Promise<{ stdout: string; stderr: string }>
}

export function clearAntigravityQuotaCaches(): void {
  unsupportedExecutables.clear()
  verifiedVersionCache.clear()
}

export async function fetchAntigravityQuota(
  deps: AntigravityQuotaFetcherDeps = {}
): Promise<EngineQuotaSnapshot> {
  const now = deps.now?.() ?? Date.now()
  const executable = await (deps.resolveExecutable
    ? deps.resolveExecutable()
    : resolveCliExecutable('agy', deps.executableOverride, deps.env))

  if (!executable) {
    return makeQuotaError(
      'antigravity',
      'cli_unavailable',
      'Antigravity CLI (`agy`) was not found in PATH.',
      now
    )
  }

  if (unsupportedExecutables.has(executable)) {
    return makeQuotaError(
      'antigravity',
      'unsupported_cli_version',
      `Antigravity CLI >= ${ANTIGRAVITY_MIN_VERSION} is required for /usage.`,
      now
    )
  }

  const runCli =
    deps.execCli ??
    (async (cmd, args, timeoutMs) => {
      const res = await execFileAsync(cmd, [...args], {
        timeout: timeoutMs,
        maxBuffer: 512 * 1024,
        signal: deps.signal,
        env: {
          ...process.env,
          ...deps.env,
          AGY_CLI_DISABLE_AUTO_UPDATE: 'true'
        }
      })
      return { stdout: res.stdout, stderr: res.stderr }
    })

  if (!verifiedVersionCache.has(executable)) {
    try {
      const { stdout, stderr } = await runCli(
        executable,
        ['--version'],
        ANTIGRAVITY_VERSION_TIMEOUT_MS
      )
      const versionText = (stdout || stderr).trim()
      if (!isVersionAtLeast(versionText, ANTIGRAVITY_MIN_VERSION)) {
        unsupportedExecutables.add(executable)
        return makeQuotaError(
          'antigravity',
          'unsupported_cli_version',
          `Antigravity CLI >= ${ANTIGRAVITY_MIN_VERSION} is required for /usage.`,
          now
        )
      }
      verifiedVersionCache.set(executable, versionText)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return makeQuotaError(
        'antigravity',
        'cli_unavailable',
        message || 'Failed to check agy version.',
        now
      )
    }
  }

  try {
    const { stdout, stderr } = await runCli(
      executable,
      ['-p', '/usage', '--output-format', 'json', '--print-timeout', '20s'],
      ANTIGRAVITY_USAGE_TIMEOUT_MS
    )

    if (stderr && stderrNeedsInteractiveSignIn(stderr)) {
      return makeQuotaError(
        'antigravity',
        'missing_credentials',
        'Antigravity requires sign-in. Run `agy` to authenticate, then refresh.',
        now,
        { retryAt: Number.MAX_SAFE_INTEGER }
      )
    }

    const parsed = parseAntigravityUsageStdout(stdout, now)
    if (!parsed) {
      return makeQuotaError(
        'antigravity',
        'unknown',
        'Unable to parse Antigravity /usage output.',
        now
      )
    }
    return parsed
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const lower = message.toLowerCase()
    if (lower.includes('429') || lower.includes('rate limit')) {
      return makeQuotaError(
        'antigravity',
        'rate_limited',
        'Antigravity API is rate-limiting this account.',
        now,
        {
          retryAt: now + 60_000
        }
      )
    }
    return makeQuotaError(
      'antigravity',
      'unknown',
      message || 'Failed to fetch Antigravity usage.',
      now
    )
  }
}
