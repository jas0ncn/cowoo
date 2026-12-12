import { createHash } from 'node:crypto'
import type { EngineQuotaBucket, EngineQuotaSnapshot } from '@cowoo/shared'
import {
  clampQuotaPercent,
  makeQuotaError,
  makeQuotaSnapshot,
  MONTHLY_WINDOW_MINUTES,
  parseRetryAfterMs,
  type EngineQuotaFetchContext
} from '../quota-snapshot-helpers.js'
import {
  formatCursorPlanLabel,
  resolveCursorBackendUrl,
  readCursorCredentials,
  type CursorCredentials
} from './cursor-credentials.js'

const CURSOR_USAGE_PATH = '/aiserver.v1.DashboardService/GetCurrentPeriodUsage'
const CURSOR_PLAN_INFO_PATH = '/aiserver.v1.DashboardService/GetPlanInfo'
const CURSOR_API_TIMEOUT_MS = 10_000
const REJECTED_TOKEN_COOLDOWN_MS = 60 * 60_000

const rejectedTokens = new Map<string, number>()

export interface RawCursorPlanUsage {
  totalSpend?: unknown
  includedSpend?: unknown
  bonusSpend?: unknown
  limit?: unknown
  remaining?: unknown
  autoPercentUsed?: unknown
  apiPercentUsed?: unknown
  totalPercentUsed?: unknown
}

export interface RawCursorSpendLimitUsage {
  totalSpend?: unknown
  pooledLimit?: unknown
  pooledUsed?: unknown
  pooledRemaining?: unknown
  individualLimit?: unknown
  individualUsed?: unknown
  individualRemaining?: unknown
  limitType?: unknown
}

export interface RawCursorPeriodUsageResponse {
  billingCycleStart?: unknown
  billingCycleEnd?: unknown
  planUsage?: RawCursorPlanUsage | null
  spendLimitUsage?: RawCursorSpendLimitUsage | null
  enabled?: unknown
}

export interface RawCursorPlanInfoResponse {
  planInfo?: {
    planName?: unknown
    name?: unknown
    membershipType?: unknown
  } | null
  planName?: unknown
  membershipType?: unknown
}

export function parseCursorTimestampMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value > 10_000_000_000 ? Math.round(value) : Math.round(value * 1000)
  }
  if (typeof value === 'string' && value.trim()) {
    const trimmed = value.trim()
    const numeric = Number(trimmed)
    if (Number.isFinite(numeric) && numeric > 0) {
      return numeric > 10_000_000_000 ? Math.round(numeric) : Math.round(numeric * 1000)
    }
    const parsed = Date.parse(trimmed)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
  }
  return null
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function resolveCursorPlanLabel(
  planResponse: RawCursorPlanInfoResponse | null | undefined,
  fallback: string | null
): string | null {
  const fromApi =
    formatCursorPlanLabel(planResponse?.planInfo?.planName) ??
    formatCursorPlanLabel(planResponse?.planInfo?.name) ??
    formatCursorPlanLabel(planResponse?.planInfo?.membershipType) ??
    formatCursorPlanLabel(planResponse?.planName) ??
    formatCursorPlanLabel(planResponse?.membershipType)
  return fromApi ?? fallback
}

export function mapCursorUsageResponse(
  usage: RawCursorPeriodUsageResponse | null | undefined,
  options: {
    readonly planInfo?: RawCursorPlanInfoResponse | null
    readonly fallbackPlanLabel?: string | null
    readonly accountLabel?: string | null
    readonly now?: number
  } = {}
): EngineQuotaSnapshot {
  const now = options.now ?? Date.now()
  const planLabel = resolveCursorPlanLabel(options.planInfo, options.fallbackPlanLabel ?? null)
  const accountLabel = options.accountLabel ?? null

  const cycleStart = parseCursorTimestampMs(usage?.billingCycleStart)
  const cycleEnd = parseCursorTimestampMs(usage?.billingCycleEnd)
  const windowMinutes =
    cycleStart !== null && cycleEnd !== null && cycleEnd > cycleStart
      ? Math.max(1, Math.round((cycleEnd - cycleStart) / 60_000))
      : MONTHLY_WINDOW_MINUTES

  const buckets: EngineQuotaBucket[] = []
  const plan = usage?.planUsage
  const autoPct = finiteNumber(plan?.autoPercentUsed)
  const apiPct = finiteNumber(plan?.apiPercentUsed)
  const totalPct = finiteNumber(plan?.totalPercentUsed)
  const limit = finiteNumber(plan?.limit)
  const spend = finiteNumber(plan?.includedSpend) ?? finiteNumber(plan?.totalSpend)

  let monthlyUsedPercent: number | null = null
  if (totalPct !== null) {
    monthlyUsedPercent = totalPct
  } else if (limit !== null && limit > 0 && spend !== null && spend >= 0) {
    monthlyUsedPercent = (spend / limit) * 100
  } else if (autoPct !== null || apiPct !== null) {
    monthlyUsedPercent = Math.max(autoPct ?? 0, apiPct ?? 0)
  }

  if (monthlyUsedPercent !== null) {
    buckets.push({
      id: 'monthly',
      label: 'Monthly',
      group: null,
      usedPercent: clampQuotaPercent(monthlyUsedPercent),
      windowMinutes,
      resetsAt: cycleEnd
    })
  }

  if (autoPct !== null) {
    buckets.push({
      id: 'auto',
      label: 'Auto',
      group: 'Auto',
      usedPercent: clampQuotaPercent(autoPct),
      windowMinutes,
      resetsAt: cycleEnd
    })
  }

  if (apiPct !== null) {
    buckets.push({
      id: 'api',
      label: 'API',
      group: 'API',
      usedPercent: clampQuotaPercent(apiPct),
      windowMinutes,
      resetsAt: cycleEnd
    })
  }

  const spendLimit = usage?.spendLimitUsage
  const onDemandLimit =
    finiteNumber(spendLimit?.individualLimit) ?? finiteNumber(spendLimit?.pooledLimit)
  const onDemandUsed =
    finiteNumber(spendLimit?.individualUsed) ??
    finiteNumber(spendLimit?.pooledUsed) ??
    finiteNumber(spendLimit?.totalSpend)
  if (onDemandLimit !== null && onDemandLimit > 0 && onDemandUsed !== null && onDemandUsed >= 0) {
    buckets.push({
      id: 'on-demand',
      label: 'On-Demand',
      group: 'On-Demand',
      usedPercent: clampQuotaPercent((onDemandUsed / onDemandLimit) * 100),
      windowMinutes,
      resetsAt: cycleEnd
    })
  }

  if (buckets.length === 0) {
    return makeQuotaSnapshot('cursor', 'unavailable', {
      accountLabel,
      planLabel,
      errorCode: 'missing_credentials',
      errorMessage: 'No active Cursor plan quota found.',
      updatedAt: now
    })
  }

  return makeQuotaSnapshot('cursor', 'ok', {
    buckets,
    accountLabel,
    planLabel,
    updatedAt: now
  })
}

export function clearCursorRejectedTokenCache(): void {
  rejectedTokens.clear()
}

export interface CursorQuotaFetcherDeps extends EngineQuotaFetchContext {
  readonly readCredentials?: () => Promise<CursorCredentials | null>
  readonly fetchImpl?: typeof fetch
  readonly bypassCooldown?: boolean
}

export async function fetchCursorQuota(
  deps: CursorQuotaFetcherDeps = {}
): Promise<EngineQuotaSnapshot> {
  const now = deps.now?.() ?? Date.now()
  const credentials = await (deps.readCredentials
    ? deps.readCredentials()
    : readCursorCredentials({ env: deps.env }))

  if (!credentials?.token) {
    if (credentials?.keychainLocked) {
      return makeQuotaError(
        'cursor',
        'missing_credentials',
        'Cursor Keychain access was denied or timed out. Allow Keychain access and refresh.',
        now,
        {
          accountLabel: credentials.accountLabel,
          planLabel: credentials.planLabel,
          retryAt: Number.MAX_SAFE_INTEGER
        }
      )
    }
    return makeQuotaSnapshot('cursor', 'unavailable', {
      accountLabel: credentials?.accountLabel ?? null,
      planLabel: credentials?.planLabel ?? null,
      errorCode: 'missing_credentials',
      errorMessage: 'No Cursor sign-in found (sign in to Cursor CLI or Cursor app).',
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
      'cursor',
      'token_expired',
      'Cursor session token expired. Re-authenticate in Cursor, then refresh.',
      now,
      {
        accountLabel: credentials.accountLabel,
        planLabel: credentials.planLabel,
        retryAt: rejectedAt + REJECTED_TOKEN_COOLDOWN_MS
      }
    )
  }

  const controller = new AbortController()
  const timeout = setTimeout(
    () => controller.abort(new Error('Request timed out')),
    CURSOR_API_TIMEOUT_MS
  )
  const onParentAbort = () => controller.abort(deps.signal?.reason)
  deps.signal?.addEventListener('abort', onParentAbort, { once: true })

  try {
    const backend = resolveCursorBackendUrl(credentials.backendUrl)
    const fetchFn = deps.fetchImpl ?? fetch
    const headers = {
      Authorization: `Bearer ${credentials.token}`,
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1'
    }
    const usagePromise = fetchFn(`${backend}${CURSOR_USAGE_PATH}`, {
      method: 'POST',
      headers,
      body: '{}',
      redirect: 'error',
      signal: controller.signal
    })
    const planPromise = fetchFn(`${backend}${CURSOR_PLAN_INFO_PATH}`, {
      method: 'POST',
      headers,
      body: '{}',
      redirect: 'error',
      signal: controller.signal
    })
      .then(async (res) => (res.ok ? ((await res.json()) as RawCursorPlanInfoResponse) : null))
      .catch(() => null)

    const [usageResponse, planInfo] = await Promise.all([usagePromise, planPromise])

    if (usageResponse.status === 401 || usageResponse.status === 403) {
      rejectedTokens.set(fingerprint, now)
      return makeQuotaError(
        'cursor',
        'token_expired',
        'Cursor session token expired. Re-authenticate in Cursor, then refresh.',
        now,
        {
          accountLabel: credentials.accountLabel,
          planLabel: credentials.planLabel,
          retryAt: now + REJECTED_TOKEN_COOLDOWN_MS
        }
      )
    }

    if (usageResponse.status === 429) {
      const retryAt =
        parseRetryAfterMs(usageResponse.headers.get('retry-after'), now) ?? now + 60_000
      return makeQuotaError(
        'cursor',
        'rate_limited',
        'Cursor usage API rate-limited. Retrying later.',
        now,
        {
          accountLabel: credentials.accountLabel,
          planLabel: credentials.planLabel,
          retryAt
        }
      )
    }

    if (!usageResponse.ok) {
      return makeQuotaError(
        'cursor',
        'network',
        `Cursor usage API returned HTTP ${usageResponse.status}.`,
        now,
        {
          accountLabel: credentials.accountLabel,
          planLabel: credentials.planLabel
        }
      )
    }

    rejectedTokens.delete(fingerprint)
    const usageJson = (await usageResponse.json()) as RawCursorPeriodUsageResponse
    return mapCursorUsageResponse(usageJson, {
      planInfo,
      fallbackPlanLabel: credentials.planLabel,
      accountLabel: credentials.accountLabel,
      now
    })
  } catch {
    return makeQuotaError('cursor', 'network', 'Failed to reach Cursor usage API.', now, {
      accountLabel: credentials.accountLabel,
      planLabel: credentials.planLabel
    })
  } finally {
    clearTimeout(timeout)
    deps.signal?.removeEventListener('abort', onParentAbort)
  }
}
