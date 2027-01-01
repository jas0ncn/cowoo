import { useEffect, useState } from 'react'

export function useTelegramRequestExpired(expiresAt: number | undefined): boolean {
  const [, setElapsed] = useState<number>()
  useEffect(() => {
    if (expiresAt === undefined) return
    const timeout = window.setTimeout(
      () => setElapsed(expiresAt),
      Math.max(0, expiresAt - Date.now())
    )
    return () => window.clearTimeout(timeout)
  }, [expiresAt])
  return expiresAt !== undefined && expiresAt <= Date.now()
}
