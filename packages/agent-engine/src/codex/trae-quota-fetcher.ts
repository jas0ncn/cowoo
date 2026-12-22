import { homedir } from 'node:os'
import type { EngineQuotaBucket, EngineQuotaSnapshot, EngineQuotaWindow } from '@cowoo/shared'
import { JsonRpcStdioClient } from '../jsonrpc-stdio-client.js'
import {
  clampQuotaPercent,
  makeQuotaError,
  makeQuotaSnapshot,
  MONTHLY_WINDOW_MINUTES,
  SESSION_WINDOW_MINUTES,
  WEEKLY_WINDOW_MINUTES,
  type EngineQuotaFetchContext
} from '../quota-snapshot-helpers.js'
import { resolveCliExecutable } from '../resolve-cli-executable.js'

const TRAE_QUOTA_TIMEOUT_MS = 10_000
const WINDOW_TOLERANCE_MINUTES = 1

export interface RawTraeRateWindow {
  usedPercent?: unknown
  windowDurationMins?: unknown
  resetsAt?: unknown
}

export interface RawTraeRateLimitSnapshot {
  limitId?: unknown
  limitName?: unknown
  primary?: RawTraeRateWindow | null
  secondary?: RawTraeRateWindow | null
  credits?: { hasCredits?: unknown; unlimited?: unknown; balance?: unknown } | null
  planType?: unknown
}

export interface RawTraePersonalPlanLimits {
  type?: unknown
  remainingPercent?: unknown
  endsAt?: unknown
}

export interface RawTraeAgentPlanUsage {
  currentPeriod?: {
    quota?: unknown
    used?: unknown
    resetsAt?: unknown
  } | null
  addonRemainingAfp?: unknown
}

export interface RawTraeRateLimitsResponse {
  rateLimits?: RawTraeRateLimitSnapshot | null
  rateLimitsByLimitId?: Record<string, RawTraeRateLimitSnapshot | null | undefined> | null
  personalPlan?: RawTraePersonalPlanLimits | null
  agentPlan?: RawTraeAgentPlanUsage | null
}

export interface RawTraeAccount {
  type?: unknown
  displayName?: unknown
  email?: unknown
  accountKind?: unknown
  planType?: unknown
}

const PLAN_LABELS: Record<string, string> = {
  free: 'Free',
  go: 'Go',
  plus: 'Plus',
  pro: 'Pro',
  prolite: 'Pro Lite',
  promax: 'Pro Max',
  team: 'Team',
  business: 'Business',
  enterprise: 'Enterprise',
  edu: 'Edu',
  personal: 'Personal'
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function parseUnixTimestampMs(value: unknown): number | null {
  const num = finiteNumber(value)
  if (num === null || num <= 0) return null
  return num > 10_000_000_000 ? Math.round(num) : Math.round(num * 1000)
}

function formatPlanType(raw: unknown): string | null {
  const key = nonEmptyString(raw)?.toLowerCase()
  if (!key || key === 'unknown') return null
  if (PLAN_LABELS[key]) return PLAN_LABELS[key]
  if (key.includes('enterprise')) return 'Enterprise'
  if (key.includes('business')) return 'Business'
  return key.charAt(0).toUpperCase() + key.slice(1)
}

function mapTraeWindow(
  raw: RawTraeRateWindow | null | undefined,
  fallbackWindowMinutes: number
): EngineQuotaWindow | null {
  const used = finiteNumber(raw?.usedPercent)
  if (used === null) return null
  const mins = finiteNumber(raw?.windowDurationMins)
  const windowMinutes =
    mins !== null && Number.isInteger(mins) && mins > 0 ? mins : fallbackWindowMinutes
  return {
    usedPercent: clampQuotaPercent(used),
    windowMinutes,
    resetsAt: parseUnixTimestampMs(raw?.resetsAt)
  }
}

function extractSessionAndWeekly(snapshot: RawTraeRateLimitSnapshot | null | undefined): {
  session: EngineQuotaWindow | null
  weekly: EngineQuotaWindow | null
} {
  const candidates = [snapshot?.primary, snapshot?.secondary].filter(
    (win): win is RawTraeRateWindow => Boolean(win && finiteNumber(win.usedPercent) !== null)
  )
  let sessionRaw: RawTraeRateWindow | null = null
  let weeklyRaw: RawTraeRateWindow | null = null

  for (const win of candidates) {
    const mins = finiteNumber(win.windowDurationMins)
    if (
      mins !== null &&
      Math.abs(mins - SESSION_WINDOW_MINUTES) <= WINDOW_TOLERANCE_MINUTES &&
      !sessionRaw
    ) {
      sessionRaw = win
    } else if (
      mins !== null &&
      Math.abs(mins - WEEKLY_WINDOW_MINUTES) <= WINDOW_TOLERANCE_MINUTES &&
      !weeklyRaw
    ) {
      weeklyRaw = win
    }
  }

  if (!sessionRaw && !weeklyRaw) {
    sessionRaw = snapshot?.primary ?? null
    weeklyRaw = snapshot?.secondary ?? null
  }

  return {
    session: mapTraeWindow(sessionRaw, SESSION_WINDOW_MINUTES),
    weekly: mapTraeWindow(weeklyRaw, WEEKLY_WINDOW_MINUTES)
  }
}

function resolveTraePlanLabel(
  response: RawTraeRateLimitsResponse | null | undefined,
  account: RawTraeAccount | null | undefined
): string | null {
  const explicit =
    formatPlanType(response?.rateLimits?.planType) ?? formatPlanType(account?.planType)
  if (explicit) return explicit
  if (response?.personalPlan?.type === 'unlimited') return 'Unlimited'
  if (response?.personalPlan?.type === 'active') return 'Personal'
  if (response?.agentPlan?.currentPeriod) return 'Agent Plan'
  const kind = nonEmptyString(account?.accountKind)?.toLowerCase()
  if (kind === 'personal') return 'Personal'
  if (kind === 'enterprise') return 'Enterprise'
  return null
}

function resolveTraeAccountLabel(account: RawTraeAccount | null | undefined): string | null {
  return nonEmptyString(account?.displayName) ?? nonEmptyString(account?.email)
}

export function mapTraeRateLimitsResponse(
  response: RawTraeRateLimitsResponse | null | undefined,
  options: {
    readonly account?: RawTraeAccount | null
    readonly requiresAuth?: boolean
    readonly now?: number
  } = {}
): EngineQuotaSnapshot {
  const now = options.now ?? Date.now()
  const accountLabel = resolveTraeAccountLabel(options.account)
  const planLabel = resolveTraePlanLabel(response, options.account)

  let { session, weekly } = extractSessionAndWeekly(response?.rateLimits)
  const byLimitId = response?.rateLimitsByLimitId ?? null
  let consumedLimitKey: string | null = null

  if (!session && !weekly && byLimitId) {
    const defaultEntry = byLimitId['default']
    if (defaultEntry) {
      const extracted = extractSessionAndWeekly(defaultEntry)
      if (extracted.session || extracted.weekly) {
        session = extracted.session
        weekly = extracted.weekly
        consumedLimitKey = 'default'
      }
    }
  }

  const buckets: EngineQuotaBucket[] = []
  const seenBucketIds = new Set<string>()
  const pushBucket = (bucket: EngineQuotaBucket) => {
    if (seenBucketIds.has(bucket.id)) return
    seenBucketIds.add(bucket.id)
    buckets.push(bucket)
  }

  // 1. Agent Plan current period (used / quota -> monthly percentage).
  const period = response?.agentPlan?.currentPeriod
  const periodQuota = finiteNumber(period?.quota)
  const periodUsed = finiteNumber(period?.used)
  if (periodQuota !== null && periodQuota > 0 && periodUsed !== null && periodUsed >= 0) {
    pushBucket({
      id: 'monthly',
      label: 'Monthly',
      group: null,
      usedPercent: clampQuotaPercent((periodUsed / periodQuota) * 100),
      windowMinutes: MONTHLY_WINDOW_MINUTES,
      resetsAt: parseUnixTimestampMs(period?.resetsAt)
    })
  }

  // 2. Personal subscription period.
  const personal = response?.personalPlan
  if (personal?.type === 'active') {
    const remaining = finiteNumber(personal.remainingPercent)
    if (remaining !== null) {
      pushBucket({
        id: 'monthly',
        label: 'Monthly',
        group: null,
        usedPercent: clampQuotaPercent(100 - remaining),
        windowMinutes: MONTHLY_WINDOW_MINUTES,
        resetsAt: parseUnixTimestampMs(personal.endsAt)
      })
    }
  } else if (personal?.type === 'unlimited' && !session && !weekly && buckets.length === 0) {
    pushBucket({
      id: 'monthly',
      label: 'Monthly',
      group: null,
      usedPercent: 0,
      windowMinutes: MONTHLY_WINDOW_MINUTES,
      resetsAt: parseUnixTimestampMs(personal.endsAt)
    })
  }

  // 3. Additional named multi-bucket limits.
  const primaryLimitId = nonEmptyString(response?.rateLimits?.limitId)
  if (byLimitId) {
    for (const [limitKey, entry] of Object.entries(byLimitId)) {
      if (!entry || limitKey === consumedLimitKey) continue
      const entryId = nonEmptyString(entry.limitId) ?? limitKey
      if (primaryLimitId && entryId === primaryLimitId) continue
      const windows = [entry.primary, entry.secondary]
        .map((win) => mapTraeWindow(win, SESSION_WINDOW_MINUTES))
        .filter((win): win is EngineQuotaWindow => win !== null)
      if (windows.length === 0) continue
      const mostUsed = windows.reduce((best, item) =>
        item.usedPercent > best.usedPercent ? item : best
      )
      pushBucket({
        id: entryId,
        label: nonEmptyString(entry.limitName) ?? entryId,
        group: null,
        usedPercent: mostUsed.usedPercent,
        windowMinutes: mostUsed.windowMinutes,
        resetsAt: mostUsed.resetsAt
      })
    }
  }

  if (session === null && weekly === null && buckets.length === 0) {
    const needsSignIn = Boolean(options.requiresAuth && !options.account)
    return makeQuotaSnapshot('trae', 'unavailable', {
      accountLabel,
      planLabel,
      errorCode: 'missing_credentials',
      errorMessage: needsSignIn
        ? 'Sign in to TRAE CLI with `traecli login` to view usage.'
        : 'TRAE CLI usage quota is unavailable for this account.',
      updatedAt: now
    })
  }

  return makeQuotaSnapshot('trae', 'ok', {
    session,
    weekly,
    buckets,
    accountLabel,
    planLabel,
    updatedAt: now
  })
}

export function recordTraeLiveRateLimits(
  params: unknown,
  record: (
    engine: 'trae',
    patch: Partial<Pick<EngineQuotaSnapshot, 'session' | 'weekly' | 'buckets' | 'planLabel'>>
  ) => void
): void {
  if (!params || typeof params !== 'object') return
  const payload = params as RawTraeRateLimitsResponse
  const mapped = mapTraeRateLimitsResponse(payload)
  if (mapped.status !== 'ok') return
  const patch: Partial<Pick<EngineQuotaSnapshot, 'session' | 'weekly' | 'buckets' | 'planLabel'>> =
    {}
  if (mapped.session !== null) patch.session = mapped.session
  if (mapped.weekly !== null) patch.weekly = mapped.weekly
  if (mapped.buckets.length > 0) patch.buckets = mapped.buckets
  if (mapped.planLabel !== null) patch.planLabel = mapped.planLabel
  if (Object.keys(patch).length > 0) record('trae', patch)
}

export interface TraeQuotaFetcherDeps extends EngineQuotaFetchContext {
  readonly resolveExecutable?: () => Promise<string | null>
}

export async function fetchTraeQuota(
  deps: TraeQuotaFetcherDeps = {}
): Promise<EngineQuotaSnapshot> {
  const now = deps.now?.() ?? Date.now()
  const executable = await (deps.resolveExecutable
    ? deps.resolveExecutable()
    : resolveCliExecutable('traecli', deps.executableOverride, deps.env))

  if (!executable) {
    return makeQuotaError('trae', 'cli_unavailable', 'TRAE CLI was not found in PATH.', now)
  }

  const client = new JsonRpcStdioClient(
    executable,
    ['app-server', '-c', 'features.memories=false'],
    { cwd: homedir(), env: deps.env }
  )
  const deadline = AbortSignal.timeout(TRAE_QUOTA_TIMEOUT_MS)
  const signal = deps.signal ? AbortSignal.any([deps.signal, deadline]) : deadline

  try {
    await client.request(
      'initialize',
      {
        clientInfo: { name: 'cowoo', title: 'Cowoo', version: '0.1.0' },
        capabilities: { experimentalApi: true }
      },
      signal
    )
    client.notify('initialized')

    const [rateLimitsResponse, accountResponse] = await Promise.all([
      client.request<RawTraeRateLimitsResponse | null>('account/rateLimits/read', {}, signal),
      client
        .request<{
          account?: RawTraeAccount | null
          requiresAuth?: boolean
          requiresOpenaiAuth?: boolean
        } | null>('account/read', {}, signal)
        .catch(() => null)
    ])

    return mapTraeRateLimitsResponse(rateLimitsResponse, {
      account: accountResponse?.account ?? null,
      requiresAuth: Boolean(accountResponse?.requiresAuth || accountResponse?.requiresOpenaiAuth),
      now
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const lower = message.toLowerCase()
    if (
      lower.includes('auth') ||
      lower.includes('login') ||
      lower.includes('token') ||
      lower.includes('unauthorized') ||
      lower.includes('api key')
    ) {
      return makeQuotaError('trae', 'missing_credentials', message, now)
    }
    if (deadline.aborted || lower.includes('timed out') || lower.includes('aborted')) {
      return makeQuotaError('trae', 'network', 'TRAE CLI quota request timed out.', now)
    }
    return makeQuotaError('trae', 'unknown', message || 'Failed to read TRAE CLI rate limits.', now)
  } finally {
    await client.closeAndWait()
  }
}
