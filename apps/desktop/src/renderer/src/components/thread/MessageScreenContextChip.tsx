import { isImageAttachment, type Message } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { Frame } from 'lucide-react'
import { AttachmentThumb } from './MessageAttachmentGallery'
import { screenSnapSelectionLabel } from '../screen-snap/screen-snap-selection-label'

export function MessageScreenContextChip({ message }: { message: Message }) {
  const { t } = useTranslation()
  const context = message.screenContext
  if (!context) return null
  const label = context.scrollCapture
    ? t('screenSnap.longCapture', { count: context.scrollCapture.screens })
    : screenSnapSelectionLabel(context)
  const attachment = message.attachments?.find(({ id }) => id === context.attachmentId)
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <Frame className="size-3.5 shrink-0 text-brand-text" />
      {attachment && isImageAttachment(attachment) ? (
        <AttachmentThumb threadId={message.threadId} attachment={attachment} label={label} />
      ) : (
        <span className="truncate text-xs text-brand-text" title={context.visibleText ?? label}>
          {label}
        </span>
      )}
    </div>
  )
}
