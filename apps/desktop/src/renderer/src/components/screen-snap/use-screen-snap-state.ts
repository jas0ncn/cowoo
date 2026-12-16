import { useEffect, useState } from 'react'
import type { ScreenSnapSessionState } from '@cowoo/shared'

export function useScreenSnapState() {
  const [state, setState] = useState<ScreenSnapSessionState>()
  useEffect(() => {
    const api = window.cowooDesktop?.screenSnap
    if (!api) return
    let received = false
    const stop = api.onState((next) => {
      received = true
      setState(next)
    })
    void api
      .getState()
      .then((next) => {
        if (!received) setState(next)
      })
      .catch(() => {})
    return () => {
      received = true
      stop()
    }
  }, [])
  return state
}
