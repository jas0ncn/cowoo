import {
  isImageAttachment,
  type MessageAttachment,
  type MessageImageAttachment
} from '@cowoo/shared'
import { ImageOff } from 'lucide-react'
import { memo, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ImagePreviewer } from '@/components/files/ImagePreviewer'
import { useWorkspaceStore } from '@/state/workspace-store'
import { splitFileName } from './file-attachment-meta'

interface AttachmentThumbProps {
  readonly threadId: string
  readonly attachment: MessageImageAttachment
}

const AttachmentThumb = memo(function AttachmentThumb({
  threadId,
  attachment
}: AttachmentThumbProps) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [url, setUrl] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const { stem, ext } = splitFileName(attachment.name)

  useEffect(() => {
    if (!daemon) return
    const abort = new AbortController()
    let objectUrl: string | null = null

    void fetch(
      `http://${daemon.host}:${daemon.port}/api/threads/${threadId}/attachments/${attachment.id}`,
      {
        headers: { Authorization: `Bearer ${daemon.token}` },
        signal: abort.signal
      }
    )
      .then((res) => {
        if (res.status === 404 || !res.ok) {
          if (!abort.signal.aborted) setMissing(true)
          return null
        }
        return res.blob()
      })
      .then((blob) => {
        if (!blob || abort.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      })
      .catch(() => {
        if (!abort.signal.aborted) setMissing(true)
      })

    return () => {
      abort.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [daemon, threadId, attachment.id])

  if (missing) {
    return (
      <div className="flex h-20 min-w-[144px] max-w-[220px] flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border bg-background/60 px-3 text-center">
        <ImageOff className="size-4 text-muted-foreground" />
        <p className="flex max-w-full items-baseline text-[11px] text-muted-foreground">
          <span className="truncate">{stem}</span>
          <span className="shrink-0">{ext}</span>
        </p>
        <p className="text-[11px] text-muted-foreground">
          {t('attachments.unavailable', 'File unavailable')}
        </p>
      </div>
    )
  }

  if (!url) {
    return <div className="h-28 w-28 animate-pulse rounded-xl border border-border bg-muted/60" />
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setPreviewOpen(true)}
        className="group relative overflow-hidden rounded-md border border-border bg-background/60 transition hover:opacity-95 focus-visible:outline-2 focus-visible:outline-ring"
      >
        <img
          src={url}
          alt={attachment.name}
          onLoad={(event) => {
            setSize({
              width: event.currentTarget.naturalWidth,
              height: event.currentTarget.naturalHeight
            })
          }}
          className="max-h-48 max-w-[16rem] object-cover"
        />
      </button>
      {previewOpen && size && (
        <ImagePreviewer
          url={url}
          name={attachment.name}
          width={size.width}
          height={size.height}
          close={() => setPreviewOpen(false)}
        />
      )}
    </>
  )
})

export const MessageAttachmentGallery = memo(function MessageAttachmentGallery({
  threadId,
  attachments
}: {
  readonly threadId: string
  readonly attachments: readonly MessageAttachment[]
}) {
  const images = attachments.filter(isImageAttachment)
  if (images.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2">
      {images.map((attachment) => (
        <AttachmentThumb key={attachment.id} threadId={threadId} attachment={attachment} />
      ))}
    </div>
  )
})
