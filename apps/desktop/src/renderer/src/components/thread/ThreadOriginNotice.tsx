import { formatThreadLink, type Message } from '@cowoo/shared'
import { Trans } from 'react-i18next'
import { ConversationThreadLink } from './ConversationThreadLink'

export function ThreadOriginNotice({
  origin
}: {
  readonly origin: NonNullable<Message['threadOrigin']>
}) {
  return (
    <p className="py-2 text-xs text-muted-foreground">
      <Trans
        i18nKey={
          origin.sourceIsDirect
            ? 'workspace.threadCreatedFromDirect'
            : 'workspace.threadCreatedFrom'
        }
        values={{ agent: origin.agentName, thread: origin.sourceTitle }}
        components={{
          sourceLink: (
            <ConversationThreadLink
              href={formatThreadLink(origin.projectId, origin.sourceThreadId)}
            />
          )
        }}
      />
    </p>
  )
}
