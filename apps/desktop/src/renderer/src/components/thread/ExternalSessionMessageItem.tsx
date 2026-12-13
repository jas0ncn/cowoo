import {
  sessionSourceToGroup,
  type ExternalSessionSourceKind,
  type SessionTurn
} from '@cowoo/shared'
import { ChevronRight } from 'lucide-react'
import { memo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { markdownLinkUrl } from '@/components/files/WorkspaceLink'
import {
  EMPTY_REHYPE_PLUGINS,
  hasMarkdownMath,
  withMathRehypePlugins,
  withMathRemarkPlugins
} from '@/components/markdown/markdown-math'
import { FoldContent } from '@/components/ui/fold-content'
import { cn } from '@/lib/class-names'
import { SessionSourceIcon, sessionGroupLabel } from './SessionSourceIcon'

const REMARK_PLUGINS = [remarkGfm]

const MARKDOWN_COMPONENTS: Components = {
  p: ({ children }) => <p className="whitespace-pre-line">{children}</p>,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  )
}

interface ExternalSessionMessageItemProps {
  readonly source: ExternalSessionSourceKind
  readonly turn: SessionTurn
}

/** Renders an external session turn aligned with Cowoo's native MessageItem and ExecutionTraceFold. */
export const ExternalSessionMessageItem = memo(function ExternalSessionMessageItem({
  source,
  turn
}: ExternalSessionMessageItemProps) {
  const { t } = useTranslation()
  const [stepsExpanded, setStepsExpanded] = useState(false)
  const timeText = turn.timestamp
    ? new Date(turn.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null

  if (turn.role === 'user') {
    return (
      <div className="flex justify-end py-2">
        <div className="chat-content max-w-[82%] rounded-2xl bg-muted/85 p-3 text-sm leading-relaxed text-foreground">
          <span className="select-text whitespace-pre-wrap break-words">{turn.content}</span>
        </div>
      </div>
    )
  }

  const groupLabel = sessionGroupLabel(sessionSourceToGroup(source))
  const math = hasMarkdownMath(turn.content)

  return (
    <div className="relative py-2.5">
      <div
        aria-hidden="true"
        className="absolute right-full top-3 mr-3 inline-flex size-9 shrink-0 select-none items-center justify-center rounded-[28%] border border-border/80 bg-card shadow-xs"
      >
        <SessionSourceIcon source={source} className="size-5" />
      </div>

      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-1.5 pt-1">
          <span className="text-sm font-semibold text-foreground">{groupLabel}</span>
          {timeText && <span className="text-xs text-muted-foreground">{timeText}</span>}
        </div>

        {turn.steps.length > 0 && (
          <div className="py-0.5">
            <button
              type="button"
              aria-expanded={stepsExpanded}
              onClick={() => setStepsExpanded((v) => !v)}
              className="group inline-flex max-w-full items-center gap-1.5 text-left text-[13px] text-muted-foreground transition hover:text-foreground"
            >
              <ChevronRight
                className={cn(
                  'size-3.5 shrink-0 text-muted-foreground/75 motion-safe:transition-transform duration-150',
                  stepsExpanded && 'rotate-90'
                )}
              />
              <span className="truncate">
                {t('externalSessions.stepsSummary', '{{count}} steps', {
                  count: turn.steps.length
                })}
              </span>
            </button>
            <FoldContent open={stepsExpanded}>
              <ul className="mt-1.5 ml-1.5 scroll-fade-bottom max-h-80 space-y-1 overflow-y-auto overscroll-contain border-l border-border pr-1.5 pl-3 text-[13px] text-muted-foreground">
                {turn.steps.map((step, idx) => (
                  <li key={`${step.name}-${idx}`} className="flex items-baseline gap-2">
                    <span className="shrink-0 font-mono text-xs font-medium text-foreground">
                      {step.name}
                    </span>
                    {step.summary && <span className="truncate">{step.summary}</span>}
                  </li>
                ))}
              </ul>
            </FoldContent>
          </div>
        )}

        {turn.content && (
          <div className="chat-content prose-cowoo message-markdown select-text text-sm text-foreground">
            <Markdown
              remarkPlugins={withMathRemarkPlugins(REMARK_PLUGINS, math)}
              rehypePlugins={withMathRehypePlugins(EMPTY_REHYPE_PLUGINS, math)}
              urlTransform={markdownLinkUrl}
              components={MARKDOWN_COMPONENTS}
            >
              {turn.content}
            </Markdown>
          </div>
        )}
      </div>
    </div>
  )
})
