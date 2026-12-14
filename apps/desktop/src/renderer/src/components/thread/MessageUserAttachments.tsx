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
  return (
    <>
      <MessageAttachmentGallery threadId={message.threadId} attachments={attachments} />
      <MessageFileAttachments
        projectId={projectId}
        threadId={message.threadId}
        attachments={attachments}
      />
    </>
  )
}
