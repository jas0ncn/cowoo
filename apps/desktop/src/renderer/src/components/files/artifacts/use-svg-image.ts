import { useEffect, useState } from 'react'
import { loadArtifactImage } from './artifact-svg-export'

type SvgImage =
  | { status: 'ready'; url: string; image: HTMLImageElement; blob: Blob }
  | { status: 'error' }

export function useSvgImage(load: (signal: AbortSignal) => Promise<Blob> | Blob) {
  const [result, setResult] = useState<{ load: typeof load; data: SvgImage }>()
  useEffect(() => {
    const abort = new AbortController()
    let url: string | undefined
    async function decode() {
      try {
        const blob = await load(abort.signal)
        if (abort.signal.aborted) return
        url = URL.createObjectURL(blob)
        const image = await loadArtifactImage(url)
        if (!abort.signal.aborted) setResult({ load, data: { status: 'ready', image, blob, url } })
      } catch {
        if (!abort.signal.aborted) setResult({ load, data: { status: 'error' } })
      }
    }
    void decode()
    return () => {
      abort.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [load])
  return result?.load === load ? result.data : undefined
}
