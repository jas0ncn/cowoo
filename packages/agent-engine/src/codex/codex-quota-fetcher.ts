import { resolveCliExecutable } from '../resolve-cli-executable.js'
import { homedir } from 'node:os'
import type { EngineQuotaSnapshot, EngineQuotaWindow } from '@cowoo/shared'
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

const CODEX_PROBE_TIMEOUT_MS = 10_000
const CODEX_WINDOW_TOLERANCE_MINUTES = 1

export interface RawCodexRateWindow {
  usedPercent?: unknown
  windowDurationMins?: unknown
  resetsAt?: unknown
}

export interface RawCodexRateLimits {
  primary?: RawCodexRateWindow | null
  secondary?: RawCodexRateWindow | null
  planType?: unknown
  individualLimit?: { remainingPercent?: unknown; resetsAt?: unknown } | null
}

function mapCodexWindow(
  raw: RawCodexRateWindow | null | undefined,
  expectedWindowMinutes: number
): EngineQuotaWindow | null {
  if (!raw || typeof raw.usedPercent !== 'number' || !Number.isFinite(raw.usedPercent)) {
    return null
  }
  const resetsAt =
    typeof raw.resetsAt === 'number' && Number.isFinite(raw.resetsAt) && raw.resetsAt > 0
      ? Math.round(raw.resetsAt * 1000)
      : null
  return {
    usedPercent: clampQuotaPercent(raw.usedPercent),
    windowMinutes: expectedWindowMinutes,
    resetsAt
  }
}

export function mapCodexRateLimitsPayload(
  raw: RawCodexRateLimits | null | undefined,
  now = Date.now()
): EngineQuotaSnapshot {
  const candidates = [raw?.primary, raw?.secondary].filter((w): w is RawCodexRateWindow =>
    Boolean(w && typeof w.usedPercent === 'number' && Number.isFinite(w.usedPercent))
  )

  let sessionRaw: RawCodexRateWindow | null = null
  let weeklyRaw: RawCodexRateWindow | null = null

  for (const win of candidates) {
    const mins = typeof win.windowDurationMins === 'number' ? win.windowDurationMins : null
    if (
      mins !== null &&
      Math.abs(mins - SESSION_WINDOW_MINUTES) <= CODEX_WINDOW_TOLERANCE_MINUTES &&
      !sessionRaw
    ) {
      sessionRaw = win
    } else if (
      mins !== null &&
      Math.abs(mins - WEEKLY_WINDOW_MINUTES) <= CODEX_WINDOW_TOLERANCE_MINUTES &&
      !weeklyRaw
    ) {
      weeklyRaw = win
    }
  }

  // Fallback to positional primary=session, secondary=weekly when duration metadata is absent.
  if (!sessionRaw && !weeklyRaw) {
    sessionRaw = raw?.primary ?? null
    weeklyRaw = raw?.secondary ?? null
  }

  const planLabel =
    typeof raw?.planType === 'string' && raw.planType.trim()
      ? raw.planType.trim().charAt(0).toUpperCase() + raw.planType.trim().slice(1)
      : null

  const individualLimit = raw?.individualLimit
  const monthly =
    typeof individualLimit?.remainingPercent === 'number' &&
    Number.isFinite(individualLimit.remainingPercent)
      ? mapCodexWindow(
          {
            usedPercent: 100 - individualLimit.remainingPercent,
            resetsAt: individualLimit.resetsAt
          },
          MONTHLY_WINDOW_MINUTES
        )
      : null

  return makeQuotaSnapshot('codex', 'ok', {
    session: mapCodexWindow(sessionRaw, SESSION_WINDOW_MINUTES),
    weekly: mapCodexWindow(weeklyRaw, WEEKLY_WINDOW_MINUTES),
    buckets: monthly ? [{ id: 'monthly', label: 'Monthly', group: null, ...monthly }] : [],
    planLabel,
    updatedAt: now
  })
}

export function recordCodexLiveRateLimits(
  params: unknown,
  record: (
    engine: 'codex',
    patch: Partial<Pick<EngineQuotaSnapshot, 'session' | 'weekly' | 'buckets' | 'planLabel'>>
  ) => void
): void {
  const rateLimits = (params as { rateLimits?: RawCodexRateLimits | null } | null)?.rateLimits
  if (!rateLimits) return
  const mapped = mapCodexRateLimitsPayload(rateLimits)
  record('codex', {
    session: mapped.session,
    weekly: mapped.weekly,
    buckets: mapped.buckets,
    planLabel: mapped.planLabel
  })
}

export interface CodexQuotaFetcherDeps extends EngineQuotaFetchContext {
  resolveExecutable?: () => Promise<string | null>
}

export async function fetchCodexQuota(
  deps: CodexQuotaFetcherDeps = {}
): Promise<EngineQuotaSnapshot> {
  const now = deps.now?.() ?? Date.now()
  const executable = await (deps.resolveExecutable
    ? deps.resolveExecutable()
    : resolveCliExecutable('codex', deps.executableOverride, deps.env))

  if (!executable) {
    return makeQuotaError('codex', 'cli_unavailable', 'Codex CLI was not found in PATH.', now)
  }

  const client = new JsonRpcStdioClient(
    executable,
    ['-c', 'features.memories=false', 'app-server'],
    { cwd: homedir(), env: deps.env }
  )

  const timeout = new Promise<never>((_, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Codex quota request timed out')),
      CODEX_PROBE_TIMEOUT_MS
    )
    deps.signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(new Error('Aborted'))
      },
      { once: true }
    )
  })

  try {
    await Promise.race([
      (async () => {
        await client.request('initialize', {
          clientInfo: { name: 'cowoo', version: '0.1.0' }
        })
        client.notify('initialized')
      })(),
      timeout
    ])

    const [response, accountResponse] = await Promise.race([
      Promise.all([
        client.request('account/rateLimits/read', {}) as Promise<{
          rateLimits?: RawCodexRateLimits | null
        } | null>,
        (
          client.request('account/read', {}) as Promise<{
            account?: { type?: string; email?: string; planType?: string } | null
          } | null>
        ).catch(() => null)
      ]),
      timeout
    ])

    const accountEmail =
      typeof accountResponse?.account?.email === 'string' && accountResponse.account.email.trim()
        ? accountResponse.account.email.trim()
        : null

    if (!response?.rateLimits) {
      return makeQuotaSnapshot('codex', 'unavailable', {
        accountLabel: accountEmail,
        errorCode: 'missing_credentials',
        errorMessage: 'Codex rate limits unavailable (API key auth or not signed in).',
        updatedAt: now
      })
    }

    const mapped = mapCodexRateLimitsPayload(response.rateLimits, now)
    return {
      ...mapped,
      accountLabel: accountEmail
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const lower = message.toLowerCase()
    if (
      lower.includes('api key') ||
      lower.includes('unauthorized') ||
      lower.includes('not logged in')
    ) {
      return makeQuotaError('codex', 'missing_credentials', message, now)
    }
    return makeQuotaError('codex', 'unknown', message || 'Failed to read Codex rate limits.', now)
  } finally {
    client.close()
  }
}
