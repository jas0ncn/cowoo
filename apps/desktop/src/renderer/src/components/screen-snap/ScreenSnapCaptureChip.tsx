import type { ScreenSnapStagedCapture } from '@cowoo/shared'
import { Frame, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ImagePreviewer } from '@/components/files/ImagePreviewer'
import { Button } from '@/components/ui/button'
import { screenSnapSelectionLabel } from './screen-snap-selection-label'

export function ScreenSnapCaptureChip({
  stage,
  preview,
  setPreview,
  onClear
}: {
  stage: ScreenSnapStagedCapture
  preview: boolean
  setPreview: (preview: boolean) => void
  onClear: () => void
}) {
  const { t } = useTranslation()
  const [url, setUrl] = useState<string | null>(null)
  const [icon, setIcon] = useState<string | null>(null)
  const api = window.cowooDesktop?.screenSnap
  useEffect(() => {
    let mounted = true
    setUrl(null)
    if (preview && stage.hasImage) {
      void api?.getCapture(stage.id).then((image) => {
        if (mounted && image) setUrl(`data:${image.mimeType};base64,${image.base64}`)
      })
    }
    return () => {
      mounted = false
    }
  }, [api, preview, stage.id, stage.hasImage])
  useEffect(() => {
    let mounted = true
    void api?.getAppIcon(stage.id).then((nextIcon) => {
      if (mounted) setIcon(nextIcon)
    })
    return () => {
      mounted = false
    }
  }, [api, stage.id])
  const { context } = stage
  const long = context.scrollCapture
  const label = long
    ? t('screenSnap.longCapture', { count: long.screens })
    : screenSnapSelectionLabel(context)
  return (
    <div
      onMouseEnter={() => {
        if (!long) setPreview(true)
      }}
      onMouseLeave={() => {
        if (!long) setPreview(false)
      }}
      className="relative flex w-fit max-w-full items-center gap-0.5 rounded-lg border border-border bg-brand-soft text-brand-text"
    >
      <Button
        size="xs"
        variant="ghost"
        className="min-w-0"
        aria-expanded={preview}
        onClick={() => setPreview(true)}
      >
        {icon ? <img src={icon} alt="" className="size-4" /> : <Frame />}
        <span className="truncate">{label}</span>
        {long && (
          <span className="shrink-0 text-muted-foreground">
            {t('screenSnap.size', context.bounds)}
          </span>
        )}
      </Button>
      <Button size="icon-xs" variant="ghost" aria-label={t('screenSnap.clear')} onClick={onClear}>
        <X />
      </Button>
      {preview && long && url && (
        <ImagePreviewer
          url={url}
          name={label}
          {...context.bounds}
          close={() => setPreview(false)}
        />
      )}
      {preview && !long && (
        <div className="absolute top-full left-0 z-20 mt-1 w-60 max-w-[80vw] space-y-1 overflow-hidden rounded-lg border border-border bg-popover p-2 text-xs text-foreground shadow-floating">
          {url && <img src={url} alt={label} className="max-h-36 w-full rounded object-contain" />}
          <div className="break-words">{label}</div>
          <div className="text-muted-foreground">{t('screenSnap.size', context.bounds)}</div>
          {context.visibleText && (
            <p className="max-h-24 overflow-auto whitespace-pre-wrap break-words select-text">
              {context.visibleText}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
