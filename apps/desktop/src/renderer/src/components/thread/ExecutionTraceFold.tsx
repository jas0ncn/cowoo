import { wooActivity } from '../woo/woo-activity'
import type { MessageStep } from '@cowoo/shared'
import { ChevronRight } from 'lucide-react'
import { memo, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FoldContent } from '@/components/ui/fold-content'
import { cn } from '@/lib/class-names'
import { useTraceFoldStore } from '@/state/trace-fold-state'
import { buildTraceSummary } from './step-summary-formatter'
import { ToolTraceRow } from './ToolTraceRow'

interface ExecutionTraceFoldProps {
  readonly woo?: boolean
  readonly messageId: string
  readonly steps: readonly MessageStep[]
  readonly duration: string
  readonly renderReply: (text: string) => ReactNode
  readonly waiting?: boolean
  readonly identity: ReactNode
  readonly controls: ReactNode
  readonly scrollable?: boolean
}

export const ExecutionTraceFold = memo(function ExecutionTraceFold({
  woo,
  messageId,
  renderReply,
  steps,
  duration,
  waiting,
  identity,
  controls,
  scrollable = true
}: ExecutionTraceFoldProps) {
  const { t } = useTranslation()
  const expanded = useTraceFoldStore((s) => s.expandedTraces.has(messageId))
  const toggleTrace = useTraceFoldStore((s) => s.toggleTrace)

  const trace = useMemo(() => {
    if (woo) return []
    const latest = steps.findLastIndex((step) => step.kind === 'text')
    return steps.filter(
      (step, index) => step.kind === 'tool' || (step.kind === 'text' && index !== latest)
    )
  }, [steps, woo])

  const summary = useMemo(
    () => (woo ? t(wooActivity(steps)) : buildTraceSummary(steps, true, t)),
    [steps, t, woo]
  )

  const expandable = trace.length > 0
  const Header = expandable ? 'button' : 'div'

  return (
    <div>
      <div
        className={cn(
          'flex min-w-0 items-center gap-2',
          // The activity dock scrolls its own list, so keep the agent header pinned while its trace scrolls.
          !scrollable && 'sticky top-0 z-10 bg-card'
        )}
      >
        {identity}
        <Header
          {...(expandable && {
            type: 'button' as const,
            'aria-expanded': expanded,
            onClick: () => toggleTrace(messageId)
          })}
          className="group inline-flex min-w-0 items-center gap-1.5 text-left text-[13px] text-muted-foreground transition hover:text-foreground"
        >
          {expandable && (
            <ChevronRight
              className={cn(
                'size-3.5 shrink-0 text-muted-foreground/75 motion-safe:transition-transform duration-150',
                expanded && 'rotate-90'
              )}
            />
          )}
          <span className={waiting ? 'truncate font-medium text-foreground' : 'truncate'}>
            {waiting ? t('sidebar.waitingForReply') : summary}
          </span>
          <span role="timer" className="shrink-0 tabular-nums">
            · {duration}
          </span>
        </Header>
        {controls}
      </div>

      <FoldContent open={expanded}>
        {trace.length > 0 && (
          <ul
            className={cn(
              'mt-1.5 ml-1.5 space-y-1 border-l border-border pr-1.5 pl-3',
              scrollable && 'scroll-fade-bottom max-h-80 overflow-y-auto overscroll-contain'
            )}
          >
            {trace.map((step, index) =>
              step.kind === 'tool' ? (
                <ToolTraceRow key={step.toolCallId} messageId={messageId} step={step} />
              ) : (
                step.kind === 'text' && (
                  <li
                    key={`text-${index}`}
                    className="prose-cowoo select-text break-words text-[13px] text-muted-foreground"
                  >
                    {renderReply(step.text)}
                  </li>
                )
              )
            )}
          </ul>
        )}
      </FoldContent>
    </div>
  )
})
