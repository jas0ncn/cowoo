import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { EngineQuotaBucket, EngineQuotaSnapshot, EngineQuotaWindow } from '@cowoo/shared'
import {
  clampQuotaPercent,
  makeQuotaError,
  makeQuotaSnapshot,
  parseRetryAfterMs,
  SESSION_WINDOW_MINUTES,
  WEEKLY_WINDOW_MINUTES,
  type EngineQuotaFetchContext
} from '../quota-snapshot-helpers.js'

const execFileAsync = promisify(execFile)

const CLAUDE_OAUTH_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'
const CLAUDE_KEYCHAIN_SERVICE = 'Claude Code-credentials'
const CLAUDE_API_TIMEOUT_MS = 10_000
const REJECTED_TOKEN_COOLDOWN_MS = 60 * 60_000

const rejectedTokens = new Map<string, number>()

interface ClaudeCredentials {
  token: string | null
  hasRefreshToken: boolean
  planLabel: string | null
  accountLabel?: string | null
}

function formatClaudePlanLabel(subscription: unknown, tier: unknown): string | null {
  const plan = typeof subscription === 'string' ? subscription.trim() : ''
  if (!plan) return null
  const match = typeof tier === 'string' ? /(?:^|_)max_(\d+x)$/i.exec(tier.trim())?.[1] : null
  if (plan.toLowerCase() === 'max' && match) {
    return `Max ${match.toLowerCase()}`
  }
  return plan.charAt(0).toUpperCase() + plan.slice(1)
}

export function parseClaudeCredentialsPayload(raw: string): ClaudeCredentials | null {
  try {
    const parsed = JSON.parse(raw) as {
      claudeAiOauth?: {
        accessToken?: unknown
        refreshToken?: unknown
        subscriptionType?: unknown
        rateLimitTier?: unknown
      }
    }
    const oauth = parsed?.claudeAiOauth
    if (!oauth || typeof oauth !== 'object') return null
    return {
      token: typeof oauth.accessToken === 'string' && oauth.accessToken ? oauth.accessToken : null,
      hasRefreshToken: typeof oauth.refreshToken === 'string' && oauth.refreshToken.length > 0,
      planLabel: formatClaudePlanLabel(oauth.subscriptionType, oauth.rateLimitTier)
    }
  } catch {
    return null
  }
}

function getKeychainAccountName(): string {
  try {
    const user = process.env.USER || process.env.USERNAME || userInfo().username
    return /^[a-zA-Z0-9._-]+$/.test(user) ? user : 'claude-code-user'
  } catch {
    return 'claude-code-user'
  }
}

function keychainServiceForConfigDir(configDir?: string): string {
  if (!configDir) return CLAUDE_KEYCHAIN_SERVICE
  const suffix = createHash('sha256').update(configDir.normalize('NFC')).digest('hex').slice(0, 8)
  return `${CLAUDE_KEYCHAIN_SERVICE}-${suffix}`
}

async function readMacKeychainPassword(service: string, account: string): Promise<string | null> {
  if (process.platform !== 'darwin') return null
  try {
    const { stdout } = await execFileAsync(
      'security',
      ['find-generic-password', '-s', service, '-a', account, '-w'],
      { timeout: 3_000 }
    )
    const trimmed = stdout.trim()
    return trimmed || null
  } catch {
    return null
  }
}

async function readClaudeAccountEmail(configDir: string): Promise<string | null> {
  try {
    const raw = await readFile(join(configDir, '..', '.claude.json'), 'utf8')
    const parsed = JSON.parse(raw) as { oauthAccount?: { emailAddress?: unknown } }
    const email = parsed?.oauthAccount?.emailAddress
    return typeof email === 'string' && email.trim() ? email.trim() : null
  } catch {
    return null
  }
}

async function readClaudeCredentials(
  env?: Record<string, string>
): Promise<ClaudeCredentials | null> {
  const customConfigDir = env?.CLAUDE_CONFIG_DIR?.trim() || process.env.CLAUDE_CONFIG_DIR?.trim()
  const configDir = customConfigDir || join(homedir(), '.claude')
  const accountLabel = await readClaudeAccountEmail(configDir)

  if (process.platform === 'darwin') {
    const account = getKeychainAccountName()
    const service = keychainServiceForConfigDir(customConfigDir)
    const keychainRaw = await readMacKeychainPassword(service, account)
    if (keychainRaw) {
      const parsed = parseClaudeCredentialsPayload(keychainRaw)
      if (parsed) return { ...parsed, accountLabel }
    }
  }

  try {
    const fileRaw = await readFile(join(configDir, '.credentials.json'), 'utf8')
    const parsed = parseClaudeCredentialsPayload(fileRaw)
    return parsed ? { ...parsed, accountLabel } : null
  } catch {
    return null
  }
}

export function parseClaudeResetTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 10_000_000_000 ? Math.round(value) : Math.round(value * 1000)
  }
  if (typeof value === 'string' && value.trim()) {
    const numeric = Number(value)
    if (Number.isFinite(numeric)) {
      return numeric > 10_000_000_000 ? Math.round(numeric) : Math.round(numeric * 1000)
    }
    const ms = Date.parse(value)
    return Number.isFinite(ms) ? ms : null
  }
  return null
}

type RawClaudeWindow = {
  utilization?: unknown
  used_percentage?: unknown
  resets_at?: unknown
}

export function mapClaudeUsageWindow(
  raw: RawClaudeWindow | null | undefined,
  windowMinutes: number
): EngineQuotaWindow | null {
  if (!raw || typeof raw !== 'object') return null
  const pct =
    typeof raw.utilization === 'number'
      ? raw.utilization
      : typeof raw.used_percentage === 'number'
        ? raw.used_percentage
        : null
  if (pct === null || !Number.isFinite(pct)) return null
  return {
    usedPercent: clampQuotaPercent(pct),
    windowMinutes,
    resetsAt: parseClaudeResetTimestamp(raw.resets_at)
  }
}

type RawClaudeOAuthUsageResponse = {
  five_hour?: RawClaudeWindow
  seven_day?: RawClaudeWindow
  limits?: Array<{
    kind?: unknown
    percent?: unknown
    resets_at?: unknown
    scope?: { model?: { display_name?: unknown } | null } | null
  }> | null
}

export function mapClaudeOAuthUsageResponse(
  data: RawClaudeOAuthUsageResponse,
  planLabel: string | null,
  now: number
): EngineQuotaSnapshot {
  const session = mapClaudeUsageWindow(data.five_hour, SESSION_WINDOW_MINUTES)
  const weekly = mapClaudeUsageWindow(data.seven_day, WEEKLY_WINDOW_MINUTES)
  const buckets: EngineQuotaBucket[] = []

  if (Array.isArray(data.limits)) {
    for (const limit of data.limits) {
      if (limit?.kind !== 'weekly_scoped' || typeof limit.percent !== 'number') continue
      const modelName =
        typeof limit.scope?.model?.display_name === 'string'
          ? limit.scope.model.display_name.trim()
          : ''
      if (!modelName) continue
      buckets.push({
        id: `weekly-${modelName.toLowerCase()}`,
        label: `${modelName} (7d)`,
        group: modelName,
        usedPercent: clampQuotaPercent(limit.percent),
        windowMinutes: WEEKLY_WINDOW_MINUTES,
        resetsAt: parseClaudeResetTimestamp(limit.resets_at)
      })
    }
  }

  return makeQuotaSnapshot('claude', 'ok', {
    session,
    weekly,
    buckets,
    planLabel,
    updatedAt: now
  })
}

export function mapClaudeRateLimitEvent(
  raw: Record<string, unknown>
): Partial<Pick<EngineQuotaSnapshot, 'session' | 'weekly'>> | null {
  const info =
    typeof raw['rate_limit_info'] === 'object' && raw['rate_limit_info'] !== null
      ? (raw['rate_limit_info'] as Record<string, unknown>)
      : raw
  const rateLimitType = typeof info['rateLimitType'] === 'string' ? info['rateLimitType'] : ''
  const utilization = typeof info['utilization'] === 'number' ? info['utilization'] : null
  if (utilization === null || !Number.isFinite(utilization)) return null
  const resetsAt = parseClaudeResetTimestamp(info['resetsAt'])
  // SDK rate_limit_event reports utilization as 0..1 or 0..100 depending on version.
  const usedPercent = clampQuotaPercent(utilization <= 1 ? utilization * 100 : utilization)

  if (rateLimitType === 'five_hour') {
    return { session: { usedPercent, windowMinutes: SESSION_WINDOW_MINUTES, resetsAt } }
  }
  if (rateLimitType === 'seven_day') {
    return { weekly: { usedPercent, windowMinutes: WEEKLY_WINDOW_MINUTES, resetsAt } }
  }
  return null
}

export function clearClaudeRejectedTokenCache(): void {
  rejectedTokens.clear()
}

export interface ClaudeQuotaFetcherDeps extends EngineQuotaFetchContext {
  readCredentials?: () => Promise<ClaudeCredentials | null>
  fetchImpl?: typeof fetch
  bypassCooldown?: boolean
}

export async function fetchClaudeQuota(
  deps: ClaudeQuotaFetcherDeps = {}
): Promise<EngineQuotaSnapshot> {
  const now = deps.now?.() ?? Date.now()
  const credentials = await (deps.readCredentials
    ? deps.readCredentials()
    : readClaudeCredentials(deps.env))

  if (!credentials?.token) {
    if (credentials?.hasRefreshToken) {
      return makeQuotaError(
        'claude',
        'token_expired',
        'Claude sign-in expired. Re-authenticate via Claude CLI.',
        now
      )
    }
    return makeQuotaSnapshot('claude', 'unavailable', {
      errorCode: 'missing_credentials',
      errorMessage: 'No Claude OAuth subscription found (API key or signed out).',
      updatedAt: now
    })
  }

  for (const [key, timestamp] of rejectedTokens) {
    if (now - timestamp >= REJECTED_TOKEN_COOLDOWN_MS) rejectedTokens.delete(key)
  }
  const fingerprint = createHash('sha256').update(credentials.token).digest('hex')
  const rejectedAt = rejectedTokens.get(fingerprint)
  if (
    !deps.bypassCooldown &&
    rejectedAt !== undefined &&
    now - rejectedAt < REJECTED_TOKEN_COOLDOWN_MS
  ) {
    return makeQuotaError(
      'claude',
      'token_expired',
      'Claude OAuth token expired. Run `claude` to refresh your session.',
      now,
      { planLabel: credentials.planLabel, retryAt: rejectedAt + REJECTED_TOKEN_COOLDOWN_MS }
    )
  }

  const controller = new AbortController()
  const timeout = setTimeout(
    () => controller.abort(new Error('Request timed out')),
    CLAUDE_API_TIMEOUT_MS
  )
  const onParentAbort = () => controller.abort(deps.signal?.reason)
  deps.signal?.addEventListener('abort', onParentAbort, { once: true })

  try {
    const fetchFn = deps.fetchImpl ?? fetch
    const response = await fetchFn(CLAUDE_OAUTH_USAGE_URL, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${credentials.token}`,
        'anthropic-beta': 'oauth-2025-04-20',
        'User-Agent': 'claude-code/2.1.0'
      },
      redirect: 'error',
      signal: controller.signal
    })

    if (response.status === 401 || response.status === 403) {
      rejectedTokens.set(fingerprint, now)
      return makeQuotaError(
        'claude',
        'token_expired',
        'Claude OAuth token expired. Run `claude` to refresh your session.',
        now,
        { planLabel: credentials.planLabel, retryAt: now + REJECTED_TOKEN_COOLDOWN_MS }
      )
    }

    if (response.status === 429) {
      const retryAt = parseRetryAfterMs(response.headers.get('retry-after'), now) ?? now + 60_000
      return makeQuotaError(
        'claude',
        'rate_limited',
        'Claude usage API rate-limited. Retrying later.',
        now,
        {
          planLabel: credentials.planLabel,
          retryAt
        }
      )
    }

    if (!response.ok) {
      return makeQuotaError(
        'claude',
        'network',
        `Claude usage API returned HTTP ${response.status}.`,
        now,
        {
          planLabel: credentials.planLabel
        }
      )
    }

    rejectedTokens.delete(fingerprint)
    const json = (await response.json()) as RawClaudeOAuthUsageResponse
    const mapped = mapClaudeOAuthUsageResponse(json, credentials.planLabel, now)
    return {
      ...mapped,
      accountLabel: credentials.accountLabel ?? null
    }
  } catch {
    return makeQuotaError('claude', 'network', 'Failed to reach Claude usage API.', now, {
      planLabel: credentials.planLabel
    })
  } finally {
    clearTimeout(timeout)
    deps.signal?.removeEventListener('abort', onParentAbort)
  }
}
