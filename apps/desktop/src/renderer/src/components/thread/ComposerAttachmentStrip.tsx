import { X } from 'lucide-react'
import { memo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ImagePreviewer } from '@/components/files/ImagePreviewer'
import {
  isPendingFolderAttachment,
  type PendingComposerAttachment
} from '@/state/composer-attachments-store'
import { ComposerFileCard } from './ComposerFileCard'
import { ComposerFolderCard } from './ComposerFolderCard'

interface PreviewTarget {
  readonly url: string
  readonly name: string
  readonly width: number
  readonly height: number
}

export const ComposerAttachmentStrip = memo(function ComposerAttachmentStrip({
  projectId,
  threadId,
  draftKey,
  items,
  submitting = false,
  onRemove
}: {
  readonly projectId?: string
  readonly threadId?: string
  readonly draftKey?: string
  readonly items: readonly PendingComposerAttachment[]
  readonly submitting?: boolean
  onRemove(localId: string): void
}) {
  const { t } = useTranslation()
  const [preview, setPreview] = useState<PreviewTarget | null>(null)
  const [dimensions, setDimensions] = useState<Record<string, { width: number; height: number }>>(
    {}
  )
  const images = items.filter((item) => item.kind === 'image' && item.previewUrl)
  const nonImages = items.filter((item) => item.kind !== 'image')
  if (items.length === 0) return null

  return (
    <>
      <div
        className={`mb-2.5 flex max-h-36 flex-col gap-2 overflow-y-auto px-0.5 ${
          submitting ? 'pointer-events-none opacity-65' : ''
        }`}
      >
        {images.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5">
            {images.map((image) => (
              <div key={image.localId} className="group relative size-14">
                <button
                  type="button"
                  onClick={() => {
                    const dim = dimensions[image.localId]
                    setPreview({
                      url: image.previewUrl!,
                      name: image.name,
                      width: dim?.width || 800,
                      height: dim?.height || 600
                    })
                  }}
                  className="block size-full overflow-hidden rounded-xl border border-border bg-muted transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <img
                    src={image.previewUrl!}
                    alt={image.name}
                    onLoad={(event) => {
                      const { naturalWidth: width, naturalHeight: height } = event.currentTarget
                      setDimensions((prev) => ({ ...prev, [image.localId]: { width, height } }))
                    }}
                    className="size-full object-cover"
                  />
                </button>
                {!submitting && (
                  <button
                    type="button"
                    aria-label={t('attachments.removeFile', {
                      name: image.name,
                      defaultValue: 'Remove {{name}}'
                    })}
                    onClick={(event) => {
                      event.stopPropagation()
                      onRemove(image.localId)
                    }}
                    className="absolute -right-1.5 -top-1.5 inline-flex size-5 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-sm transition hover:bg-accent hover:text-foreground"
                  >
                    <X className="size-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        {nonImages.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {nonImages.map((item) =>
              isPendingFolderAttachment(item) ? (
                <ComposerFolderCard
                  key={item.localId}
                  item={item}
                  items={items}
                  submitting={submitting}
                  onRemove={onRemove}
                />
              ) : (
                <ComposerFileCard
                  key={item.localId}
                  projectId={projectId}
                  threadId={threadId}
                  draftKey={draftKey}
                  item={item}
                  items={items}
                  submitting={submitting}
                  onRemove={onRemove}
                />
              )
            )}
          </div>
        )}
      </div>
      {preview && (
        <ImagePreviewer
          url={preview.url}
          name={preview.name}
          width={preview.width}
          height={preview.height}
          close={() => setPreview(null)}
        />
      )}
    </>
  )
})

/** @deprecated Prefer ComposerAttachmentStrip */
export { ComposerAttachmentStrip as ComposerImageStrip }
