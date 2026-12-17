import type { ScreenSnapSettingsState } from '@cowoo/shared'
import { useEffect, useState } from 'react'

export function useScreenSnapSettings(refresh: 'once' | 'live' | false) {
  const api = window.cowooDesktop?.screenSnap
  const [value, setValue] = useState<ScreenSnapSettingsState>()
  useEffect(() => {
    if (!api || !refresh) return
    let revision = 0
    const read = () => {
      const id = ++revision
      void api
        .getSettings()
        .then((next) => {
          if (id === revision) setValue(next)
        })
        .catch(() => {})
    }
    read()
    const timer = refresh === 'live' ? setInterval(read, 750) : undefined
    if (refresh === 'live') window.addEventListener('focus', read)
    return () => {
      ++revision
      clearInterval(timer)
      window.removeEventListener('focus', read)
    }
  }, [api, refresh])
  return [value, setValue] as const
}
