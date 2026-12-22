import { MAX_FILE_ATTACHMENT_BYTES, MAX_IMAGE_ATTACHMENT_BYTES } from '@cowoo/shared'
import { FileUp } from 'lucide-react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { canAttachLocalFolders } from './composer-folder-ingest'

export const WorkspaceDropOverlay = memo(function WorkspaceDropOverlay({
  visible
}: {
  readonly visible: boolean
}) {
  const { t } = useTranslation()
  if (!visible) return null
  const imageMb = Math.round(MAX_IMAGE_ATTACHMENT_BYTES / (1024 * 1024))
  const fileMb = Math.round(MAX_FILE_ATTACHMENT_BYTES / (1024 * 1024))
  const supportsFolders = canAttachLocalFolders()
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary/70 bg-background/80 backdrop-blur-[2px] transition-opacity duration-150"
    >
      <div className="flex max-w-[340px] flex-col items-center gap-2 rounded-2xl border border-border/80 bg-card/95 px-6 py-5 text-center shadow-floating">
        <div className="flex size-10 items-center justify-center rounded-xl bg-brand-soft text-brand-text">
          <FileUp className="size-5" />
        </div>
        <p className="text-[13px] font-semibold text-foreground">
          {supportsFolders
            ? t('attachments.dropOverlayTitleDesktop', 'Drop files or folders to attach')
            : t('attachments.dropOverlayTitle', 'Drop files to attach')}
        </p>
        <p className="text-xs text-muted-foreground">
          {supportsFolders
            ? t(
                'attachments.dropOverlayHintDesktop',
                'Images up to {{imageMb}} MB · Files up to {{fileMb}} MB · Folders attached by local path',
                { imageMb, fileMb }
              )
            : t(
                'attachments.dropOverlayHint',
                'Images up to {{imageMb}} MB · Other files up to {{fileMb}} MB',
                { imageMb, fileMb }
              )}
        </p>
      </div>
    </div>
  )
})
