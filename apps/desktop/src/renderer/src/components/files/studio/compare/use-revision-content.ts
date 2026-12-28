import { useCallback, useEffect, useState } from 'react'
import { fetchArtifactRevisionBlob, restoreArtifactRevision } from '@/state/thread-artifacts-store'

export function useRevisionBlobUrl(
  threadId: string,
  artifactId: string,
  revisionId: string
): { readonly url: string | null; readonly loading: boolean; readonly error: boolean } {
  const [url, setUrl] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)

  useEffect(() => {
    let active = true
    let objectUrl: string | null = null
    setUrl(null)
    setLoading(true)
    setError(false)
    void fetchArtifactRevisionBlob(threadId, artifactId, revisionId)
      .then((blob) => {
        if (!active) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
        setLoading(false)
      })
      .catch(() => {
        if (!active) return
        setError(true)
        setLoading(false)
      })
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [threadId, artifactId, revisionId])

  return { url, loading, error }
}

export function useRevisionText(
  threadId: string,
  artifactId: string,
  revisionId: string
): { readonly text: string | null; readonly loading: boolean; readonly error: boolean } {
  const [text, setText] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)

  useEffect(() => {
    let active = true
    setText(null)
    setLoading(true)
    setError(false)
    void fetchArtifactRevisionBlob(threadId, artifactId, revisionId)
      .then((blob) => blob.text())
      .then((value) => {
        if (!active) return
        setText(value)
        setLoading(false)
      })
      .catch(() => {
        if (!active) return
        setError(true)
        setLoading(false)
      })
    return () => {
      active = false
    }
  }, [threadId, artifactId, revisionId])

  return { text, loading, error }
}

export function useRevisionRestore(
  threadId: string,
  artifactId: string,
  revisionId: string,
  onClose: () => void,
  onRestored?: () => void
) {
  const [restoring, setRestoring] = useState(false)

  const restore = useCallback(async () => {
    setRestoring(true)
    try {
      await restoreArtifactRevision(threadId, artifactId, revisionId)
      onClose()
      onRestored?.()
    } finally {
      setRestoring(false)
    }
  }, [threadId, artifactId, revisionId, onClose, onRestored])

  return { restoring, restore }
}
