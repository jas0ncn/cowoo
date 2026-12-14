import { useEffect, useRef, useState } from 'react'

export function useArtifactCopy() {
  const [copied, setCopied] = useState<string>()
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  async function copy(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(id)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(undefined), 1200)
    } catch {
      setCopied(undefined)
    }
  }
  return { copied, copy }
}
