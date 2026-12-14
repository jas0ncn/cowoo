import type { Message } from '@cowoo/shared'
import { MessageAttachmentGallery } from './MessageAttachmentGallery'
import { MessageFileAttachments } from './MessageFileAttachments'

export function MessageUserAttachments({
  projectId,
  message
}: {
  projectId: string | null
  message: Message
}) {
  const attachments = (message.attachments ?? []).filter(
    (item) => item.id !== message.screenContext?.attachmentId
  )
  if (attachments.length === 0) return null
  return (
    <div className="flex min-w-0 max-w-[82%] flex-col items-end gap-2">
      <MessageAttachmentGallery threadId={message.threadId} attachments={attachments} />
      <MessageFileAttachments
        projectId={projectId}
        threadId={message.threadId}
        attachments={attachments}
      />
    </div>
  )
}
