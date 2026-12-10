import { formatThreadLink, type AutomationRun } from '@cowoo/shared'
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatMessageTimestamp } from '@/components/thread/message-timestamp'
import { ConversationThreadLink } from '@/components/thread/ConversationThreadLink'

interface AutomationRunsPanelProps {
  readonly runs: readonly AutomationRun[]
  readonly projectId: string
}

export function AutomationRunsPanel({ runs, projectId }: AutomationRunsPanelProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage || i18n.language || 'en'

  if (runs.length === 0) {
    return (
      <div className="border-t border-border/60 px-4 py-3 text-xs text-muted-foreground">
        {t('automations.noRuns', 'No runs recorded yet.')}
      </div>
    )
  }

  return (
    <div className="divide-y divide-border/50 border-t border-border/60 bg-muted/20">
      {runs.map((run) => {
        const durationSec =
          run.completedAt !== null
            ? Math.max(0, Math.round((run.completedAt - run.startedAt) / 1000))
            : null
        return (
          <div key={run.id} className="space-y-1 px-4 py-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                {run.status === 'running' ? (
                  <Loader2 className="size-3.5 animate-spin text-brand-text" />
                ) : run.status === 'done' ? (
                  <CheckCircle2 className="size-3.5 text-emerald-500" />
                ) : (
                  <AlertCircle className="size-3.5 text-destructive" />
                )}
                <span>
                  {run.status === 'running'
                    ? t('automations.statusRunning', 'Running')
                    : run.status === 'done'
                      ? t('automations.statusDone', 'Succeeded')
                      : t('automations.statusError', 'Failed')}
                </span>
              </span>
              <span className="flex items-center gap-2 tabular-nums text-muted-foreground">
                {run.threadId && projectId && (
                  <ConversationThreadLink href={formatThreadLink(projectId, run.threadId)}>
                    {t('automations.openThread', 'Open thread')}
                  </ConversationThreadLink>
                )}
                <span>
                  {formatMessageTimestamp(run.startedAt, locale)}
                  {durationSec !== null ? ` · ${durationSec}s` : ''}
                </span>
              </span>
            </div>
            {run.errorMessage ? (
              <p className="whitespace-pre-wrap text-destructive">{run.errorMessage}</p>
            ) : run.output ? (
              <p className="line-clamp-4 whitespace-pre-wrap text-muted-foreground">{run.output}</p>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
