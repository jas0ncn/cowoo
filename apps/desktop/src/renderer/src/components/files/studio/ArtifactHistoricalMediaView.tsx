import type { ArtifactRevisionSummary, FileBrowserPreview } from '@cowoo/shared'
import { lazy, Suspense, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fetchArtifactRevisionBlob } from '@/state/thread-artifacts-store'
import { toolTabId, type WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import { PdfLoadingSkeleton } from '../pdf/PdfLoadingSkeleton'

const FilePdfPreview = lazy(() => import('../pdf/FilePdfPreview'))

type LoadedRevisionMedia =
  | { readonly state: 'loading' }
  | { readonly state: 'error' }
  | {
      readonly state: 'ready'
      readonly blob: Blob
      readonly url: string
      readonly text: string | null
    }

const MAX_FALLBACK_TEXT_BYTES = 2 * 1024 * 1024

const TEXT_APPLICATION_MIME_TYPES = new Set([
  'application/json',
  'application/x-ndjson',
  'application/ndjson',
  'application/xml',
  'application/javascript',
  'application/ecmascript',
  'application/typescript',
  'application/x-yaml',
  'application/yaml',
  'application/toml',
  'application/sql',
  'application/x-sh',
  'application/x-shellscript'
])

export function normalizeHistoricalMimeType(mimeType: string): string {
  return mimeType.split(';')[0]?.trim().toLowerCase() ?? ''
}

export function resolveHistoricalMediaKind(
  fileKind: Extract<FileBrowserPreview, { kind: string }>['kind'] | undefined,
  mimeType: string
): 'image' | 'video' | 'pdf' | 'text' | 'other' {
  const normalized = normalizeHistoricalMimeType(mimeType)
  if (fileKind === 'image' || normalized.startsWith('image/')) return 'image'
  if (fileKind === 'video' || normalized.startsWith('video/')) return 'video'
  if (fileKind === 'pdf' || normalized === 'application/pdf') return 'pdf'
  if (
    normalized.startsWith('text/') ||
    TEXT_APPLICATION_MIME_TYPES.has(normalized) ||
    normalized.endsWith('+json') ||
    normalized.endsWith('+xml')
  ) {
    return 'text'
  }
  return 'other'
}

export function decodeUtf8TextBytes(bytes: Uint8Array): string | null {
  if (bytes.byteLength > MAX_FALLBACK_TEXT_BYTES) return null
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 0) return null
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

export async function readHistoricalText(
  blob: Blob,
  mediaKind: 'image' | 'video' | 'pdf' | 'text' | 'other'
): Promise<string | null> {
  if (mediaKind === 'text') return await blob.text()
  if (mediaKind !== 'other' || blob.size > MAX_FALLBACK_TEXT_BYTES) return null
  return decodeUtf8TextBytes(new Uint8Array(await blob.arrayBuffer()))
}

export function ArtifactHistoricalMediaView({
  tab,
  file,
  threadId,
  artifactId,
  revision
}: {
  readonly tab: WorkspaceFileTab
  readonly file?: Extract<FileBrowserPreview, { kind: string }>
  readonly threadId: string
  readonly artifactId: string
  readonly revision: ArtifactRevisionSummary
}) {
  const { t } = useTranslation()
  const [loaded, setLoaded] = useState<LoadedRevisionMedia>({ state: 'loading' })
  const mediaKind = resolveHistoricalMediaKind(file?.kind, revision.mimeType)
  const fileName = tab.displayName ?? tab.path.split(/[\\/]/).pop() ?? tab.path

  useEffect(() => {
    let active = true
    let objectUrl: string | null = null
    setLoaded({ state: 'loading' })

    void fetchArtifactRevisionBlob(threadId, artifactId, revision.id)
      .then(async (blob) => {
        if (!active) return
        const text = await readHistoricalText(blob, mediaKind)
        if (!active) return
        if (mediaKind === 'image' || mediaKind === 'video') {
          objectUrl = URL.createObjectURL(blob)
        }
        setLoaded({ state: 'ready', blob, url: objectUrl ?? '', text })
      })
      .catch(() => {
        if (active) setLoaded({ state: 'error' })
      })

    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [artifactId, mediaKind, revision.id, threadId])

  if (loaded.state === 'loading') {
    return <p className="p-3 text-xs text-muted-foreground">{t('files.loading')}</p>
  }
  if (loaded.state === 'error') {
    return <p className="p-3 text-xs text-destructive">{t('artifacts.requestFailed')}</p>
  }

  if (mediaKind === 'pdf') {
    return (
      <div data-historical-media-view="pdf" className="flex min-h-0 flex-1 flex-col">
        <Suspense fallback={<PdfLoadingSkeleton />}>
          <FilePdfPreview
            tabId={`${toolTabId(tab)}:rev:${revision.id}`}
            fileName={fileName}
            source={{ kind: 'blob', blob: loaded.blob, localId: revision.id }}
          />
        </Suspense>
      </div>
    )
  }

  if (mediaKind === 'video') {
    return (
      <div
        data-historical-media-view="video"
        className="grid min-h-0 flex-1 place-items-center overflow-auto bg-muted/20 p-4"
      >
        <video
          aria-label={fileName}
          controls
          playsInline
          preload="metadata"
          src={loaded.url}
          className="block max-h-[65vh] max-w-full rounded-md bg-black shadow-xs"
        />
      </div>
    )
  }

  if (mediaKind === 'image') {
    return (
      <div
        data-historical-media-view="image"
        className="grid min-h-0 flex-1 place-items-center overflow-auto bg-muted/20 p-6"
      >
        <img
          src={loaded.url}
          alt={fileName}
          className="block max-h-[68vh] max-w-full rounded-sm object-contain shadow-xs"
        />
      </div>
    )
  }

  if (loaded.text !== null) {
    return (
      <pre
        data-historical-media-view="text"
        className="min-h-0 flex-1 overflow-auto p-4 font-mono text-xs whitespace-pre-wrap text-foreground"
      >
        {loaded.text}
      </pre>
    )
  }

  return <p className="p-3 text-xs text-muted-foreground">{fileName}</p>
}
