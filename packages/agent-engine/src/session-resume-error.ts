import type { UnifiedAgentEvent } from '@cowoo/shared'

export function sessionFailureReason(message: string) {
  return /active writer|(?:session|thread|conversation)[^\n]*\b(?:in use|locked|already (?:active|running|open)|busy)\b|(?:another|other) (?:instance|process|client)[^\n]*(?:using|holding|writing)/i.test(
    message
  )
    ? 'busy'
    : 'failed'
}

export function sessionResumeError(
  error: unknown,
  canFork: boolean,
  busy = false
): Extract<UnifiedAgentEvent, { type: 'error' }> {
  const message = error instanceof Error ? error.message : String(error)
  return {
    type: 'error',
    message,
    resumeFailure: busy ? 'busy' : sessionFailureReason(message),
    canFork
  }
}
