import { useEffect, useRef } from 'react'
import { useUiShellStore } from '@/state/ui-shell-store'

export function useShortcutRowFocus(ready: boolean) {
  const row = useRef<HTMLDivElement>(null)
  const requested = useUiShellStore((s) => s.settingsFocusTarget === 'screenSnapShortcut')
  const open = useUiShellStore((s) => s.settingsOpen)

  useEffect(() => {
    if (!open || !requested || !ready) return
    const frame = requestAnimationFrame(() => {
      if (!row.current) return
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      row.current.scrollIntoView({ block: 'center', behavior: reduced ? 'instant' : 'smooth' })
      row.current.dataset.highlighted = 'true'
      useUiShellStore.getState().clearSettingsFocusTarget()
    })
    return () => cancelAnimationFrame(frame)
  }, [open, requested, ready])

  useEffect(() => {
    const element = row.current
    if (!element?.dataset.highlighted || requested) return
    const done = () => {
      delete element.dataset.highlighted
    }
    const timer = setTimeout(done, 1800)
    return () => {
      clearTimeout(timer)
      done()
    }
  }, [requested, open])
  return row
}
