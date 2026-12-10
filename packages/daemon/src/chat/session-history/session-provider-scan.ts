import { diagnosticErrorCode } from '@cowoo/shared'
import type { DaemonLogWriter } from '../../server/daemon-log.js'
import type { ExternalSessionProvider } from './session-provider-contract.js'

export async function scanExternalSessionProvider(
  provider: ExternalSessionProvider,
  timeoutMs: number,
  log?: DaemonLogWriter
) {
  const startedAt = Date.now()
  try {
    const records = await provider.listRawSessions()
    const elapsedMs = Date.now() - startedAt
    if (elapsedMs > timeoutMs) {
      log?.({
        event: 'session_index_issue',
        provider: provider.group,
        reason: 'slow_scan',
        elapsedMs
      })
    }
    return records
  } catch (error) {
    log?.({
      event: 'session_index_issue',
      provider: provider.group,
      reason: 'scan_failed',
      elapsedMs: Date.now() - startedAt,
      code: diagnosticErrorCode(error)
    })
    throw error
  }
}
