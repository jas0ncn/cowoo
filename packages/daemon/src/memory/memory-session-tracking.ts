export type MemorySessionTrackingOutcome = 'recorded' | 'unchanged' | 'skipped' | 'failed'

const failedTracking = new Set<string>()

function trackingKey(threadId: string, agentId: string, audienceKey: string): string {
  return `${threadId}\u0000${agentId}\u0000${audienceKey}`
}

export function markMemorySessionTrackingFailed(
  threadId: string,
  agentId: string,
  audienceKey: string
): void {
  failedTracking.add(trackingKey(threadId, agentId, audienceKey))
}

export function clearMemorySessionTrackingFailed(
  threadId: string,
  agentId: string,
  audienceKey: string
): void {
  failedTracking.delete(trackingKey(threadId, agentId, audienceKey))
}

export function hasMemorySessionTrackingFailed(
  threadId: string,
  agentId: string,
  audienceKey: string
): boolean {
  return failedTracking.has(trackingKey(threadId, agentId, audienceKey))
}

export function threadHasMemorySessionTrackingFailed(threadId: string): boolean {
  const prefix = `${threadId}\u0000`
  for (const key of failedTracking) {
    if (key.startsWith(prefix)) {
      return true
    }
  }

  return false
}
