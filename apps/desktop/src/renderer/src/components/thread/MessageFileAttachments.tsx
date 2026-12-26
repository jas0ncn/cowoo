import { isFolderAttachment, isImageAttachment, type MessageAttachment } from '@cowoo/shared'
import { memo } from 'react'
import { MessageFileCard } from './MessageFileCard'
import { MessageFolderCard } from './MessageFolderCard'

export const MessageFileAttachments = memo(function MessageFileAttachments({
  projectId,
  threadId,
  attachments
}: {
  readonly projectId: string | null
  readonly threadId: string
  readonly attachments: readonly MessageAttachment[]
}) {
  const nonImages = attachments.filter((item) => !isImageAttachment(item))
  if (nonImages.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2">
      {nonImages.map((attachment) =>
        isFolderAttachment(attachment) ? (
          <MessageFolderCard key={attachment.id} attachment={attachment} />
        ) : (
          <MessageFileCard
            key={attachment.id}
            projectId={projectId}
            threadId={threadId}
            attachment={attachment}
          />
        )
      )}
    </div>
  )
})
