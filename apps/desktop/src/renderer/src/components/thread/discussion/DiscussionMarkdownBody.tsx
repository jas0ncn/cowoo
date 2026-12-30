import { displayStructuredAgentMentions, type Agent, type DiscussionMessage } from '@cowoo/shared'
import { Children, memo, useMemo } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { WorkspaceLink, markdownLinkUrl } from '@/components/files/WorkspaceLink'
import { MarkdownCodeBlock } from '@/components/markdown/MarkdownCodeBlock'
import { renderTextWithMentions } from '../AgentMentionText'

export const DiscussionMarkdownBody = memo(function DiscussionMarkdownBody({
  message,
  projectId,
  agents
}: {
  message: DiscussionMessage
  projectId: string
  agents: readonly Agent[]
}) {
  const roster = useMemo(() => new Map(agents.map((a) => [a.name.toLowerCase(), a])), [agents])
  return (
    <div
      data-discussion-quote-msg={message.id}
      className="prose-cowoo message-markdown min-w-0 select-text overflow-x-auto text-[13px] leading-relaxed [overflow-wrap:anywhere]"
    >
      <Markdown
        remarkPlugins={[remarkGfm]}
        urlTransform={markdownLinkUrl}
        components={{
          pre: MarkdownCodeBlock,
          img: ({ alt }) => <span>{alt}</span>,
          a: ({ href, children }) =>
            href ? (
              <WorkspaceLink workspace={{ projectId, threadId: message.threadId }} href={href}>
                {children}
              </WorkspaceLink>
            ) : (
              children
            ),
          p: ({ children }) => (
            <p className="whitespace-pre-line">
              {Children.map(children, (part) =>
                typeof part === 'string' ? renderTextWithMentions(part, roster) : part
              )}
            </p>
          )
        }}
      >
        {displayStructuredAgentMentions(message.content)}
      </Markdown>
    </div>
  )
})
