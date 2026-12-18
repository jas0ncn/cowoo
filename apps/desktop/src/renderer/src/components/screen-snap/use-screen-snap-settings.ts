import type { ScreenSnapBridge, ScreenSnapSettingsState } from '@cowoo/shared'
import { useEffect, useState } from 'react'

export function observeScreenSnapSettings(
  api: Pick<ScreenSnapBridge, 'getSettings'>,
  refresh: 'once' | 'live',
  update: (value: ScreenSnapSettingsState) => void,
  unavailable: () => void
) {
  let revision = 0
  let poll: ReturnType<typeof setTimeout> | undefined
  const deadline = setTimeout(unavailable, 4000)
  const read = async () => {
    clearTimeout(poll)
    const id = ++revision
    try {
      const next = await api.getSettings()
      if (id === revision) update(next)
    } catch {
      if (id === revision) unavailable()
    } finally {
      // A slow permission check must finish before the next poll supersedes it.
      if (id === revision) {
        clearTimeout(deadline)
        if (refresh === 'live') poll = setTimeout(read, 750)
      }
    }
  }
  void read()
  if (refresh === 'live') window.addEventListener('focus', read)
  return () => {
    ++revision
    clearTimeout(deadline)
    clearTimeout(poll)
    window.removeEventListener('focus', read)
  }
}

export function useScreenSnapSettings(refresh: 'once' | 'live' | false) {
  const api = window.cowooDesktop?.screenSnap
  const [value, setValue] = useState<ScreenSnapSettingsState | null>()
  useEffect(() => {
    if (!api || !refresh) return
    // A failed first read releases pending navigation. Later failures keep the last good snapshot.
    return observeScreenSnapSettings(api, refresh, setValue, () =>
      setValue((current) => current ?? null)
    )
  }, [api, refresh])
  return [value, setValue] as const
}
