function isLoopbackHttpUrl(url: string): boolean {
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(url.trim())
}

export function resolveWeixinRedirectBaseUrl(defaultBaseUrl: string, redirectHost: string): string {
  const trimmed = redirectHost.trim().replace(/\/+$/, '')
  if (/^https:\/\//i.test(trimmed)) return trimmed
  if (/^http:\/\//i.test(trimmed)) {
    return isLoopbackHttpUrl(defaultBaseUrl) ? trimmed : trimmed.replace(/^http:\/\//i, 'https://')
  }
  return `${isLoopbackHttpUrl(defaultBaseUrl) ? 'http://' : 'https://'}${trimmed}`
}

export function isWeixinAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
}

export function sleepCancellable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted || ms <= 0) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}
