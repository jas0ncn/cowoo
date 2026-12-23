import { ImagePreviewer } from './ImagePreviewer'
import { FileQuestion, FolderOpen, Globe } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { daemonResponse } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'
import { messageLinkTarget } from './message-link-target'
import type { BrowserWorkspace } from './use-workspace-file-request'

export function FileUnavailable({
  name,
  missing,
  hint,
  onOpenInBrowser,
  openBrowserLabel,
  onReveal,
  revealLabel,
  children
}: {
  name: string
  missing?: boolean
  hint?: string
  onOpenInBrowser?: () => void
  openBrowserLabel?: string
  onReveal?: () => void
  revealLabel?: string
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const showOpenBrowser = !missing && Boolean(onOpenInBrowser && openBrowserLabel)
  const showReveal = !missing && Boolean(onReveal && revealLabel)
  return (
    <div
      role="status"
      className="flex min-h-32 flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground"
    >
      <FileQuestion aria-hidden className="size-6" />
      <p className="text-sm">{t(missing ? 'files.missing' : 'files.unavailable')}</p>
      <span className="max-w-full truncate text-xs">{name.split(/[\\/]/).pop()}</span>
      {!missing && hint && <p className="max-w-xs text-xs text-muted-foreground/85">{hint}</p>}
      {(showOpenBrowser || showReveal || children) && (
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          {children}
          {showOpenBrowser && (
            <Button variant="default" size="sm" onClick={onOpenInBrowser}>
              <Globe className="size-3.5 shrink-0" />
              <span className="whitespace-nowrap">{openBrowserLabel}</span>
            </Button>
          )}
          {showReveal && (
            <Button variant="outline" size="sm" onClick={onReveal}>
              <FolderOpen className="size-3.5 shrink-0" />
              <span className="whitespace-nowrap">{revealLabel}</span>
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

export function WorkspaceImage({
  src,
  inline = false,
  sourceFile,
  workspace,
  alt = ''
}: {
  src: string
  inline?: boolean
  sourceFile?: string
  workspace: BrowserWorkspace
  alt?: string
}) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const target = messageLinkTarget(src, sourceFile)
  const path = target?.kind === 'file' ? target.path : undefined
  const { projectId, threadId } = workspace
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  const [image, setImage] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setFailed(false)
    setImage('')
    if (!path || !daemon) return
    const abort = new AbortController()
    let url: string | undefined
    const params = new URLSearchParams({ path })
    if (threadId) params.set('threadId', threadId)
    void daemonResponse(
      daemon,
      `/api/projects/${encodeURIComponent(projectId)}/files/image?${params}`,
      { signal: abort.signal }
    )
      .then((r) => r.blob())
      .then((blob) => {
        if (!abort.signal.aborted) {
          url = URL.createObjectURL(blob)
          setImage(url)
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true)
      })
    return () => {
      abort.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [daemon, path, projectId, threadId])
  if (failed || !target)
    return inline || sourceFile ? (
      <span className="inline-block rounded border border-border px-2 py-1 text-xs text-muted-foreground">
        {t('files.unavailable')} {alt}
      </span>
    ) : (
      <FileUnavailable name={src} />
    )
  const url = target.kind === 'web' ? target.url : image
  return url ? (
    <>
      <button
        type="button"
        className="max-w-full cursor-zoom-in"
        aria-label={t('files.enlarge', { name: alt || src })}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          const img = e.currentTarget.querySelector('img')
          if (img?.naturalWidth) setSize({ width: img.naturalWidth, height: img.naturalHeight })
        }}
      >
        <img
          loading="lazy"
          decoding="async"
          src={url}
          alt={alt}
          className="max-w-full object-contain"
          onError={() => setFailed(true)}
        />
      </button>
      {size && (
        <ImagePreviewer
          url={url}
          name={
            (target.kind === 'file' ? target.path : new URL(url).pathname).split(/[\\/]/).pop() ||
            'image'
          }
          {...size}
          close={() => setSize(null)}
        />
      )}
    </>
  ) : null
}
