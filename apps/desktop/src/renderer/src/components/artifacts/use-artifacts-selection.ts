import { useState, type MouseEvent } from 'react'

export function useArtifactsSelection() {
  const [mode, setMode] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [anchor, setAnchor] = useState<string | null>(null)
  return {
    mode,
    selected,
    start: () => setMode(true),
    clear() {
      setMode(false)
      setSelected(new Set())
      setAnchor(null)
    },
    pick(id: string, order: readonly string[], event: MouseEvent) {
      if (!mode && !event.shiftKey && !event.metaKey && !event.ctrlKey) return false
      setMode(true)
      setSelected((current) => {
        const next = new Set(current)
        const from = anchor ? order.indexOf(anchor) : -1
        const to = order.indexOf(id)
        if (event.shiftKey && from !== -1 && to !== -1) {
          for (const item of order.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(item)
        } else if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })
      if (!event.shiftKey || !anchor) setAnchor(id)
      return true
    }
  }
}
