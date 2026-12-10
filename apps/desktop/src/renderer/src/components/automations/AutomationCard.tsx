import type { Automation } from '@cowoo/shared'
import { Bot, ChevronDown, ChevronRight, Clock, Loader2, Pencil, Play, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatMessageTimestamp } from '@/components/thread/message-timestamp'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { EMPTY_AUTOMATION_RUNS, useAutomationsStore } from '@/state/automations-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { AutomationRunsPanel } from './AutomationRunsPanel'

interface AutomationCardProps {
  readonly automation: Automation
  readonly onEdit: (automation: Automation) => void
}

export function AutomationCard({ automation, onEdit }: AutomationCardProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage || i18n.language || 'en'
  const [expanded, setExpanded] = useState(false)
  const [busy, setBusy] = useState(false)

  const runs = useAutomationsStore(
    (s) => s.runsByAutomation[automation.id] ?? EMPTY_AUTOMATION_RUNS
  )
  const updateAutomation = useAutomationsStore((s) => s.updateAutomation)
  const deleteAutomation = useAutomationsStore((s) => s.deleteAutomation)
  const runNow = useAutomationsStore((s) => s.runNow)
  const loadRuns = useAutomationsStore((s) => s.loadRuns)
  const threadTitle = useWorkspaceStore((s) =>
    s.threadsByProject[automation.projectId ?? '']?.find(
      (thread) => thread.id === automation.threadId
    )
  )?.title

  const isRunning = automation.lastRunStatus === 'running'
  const setupRequired = automation.runContext === null
  const missingThread = automation.runContext === 'fixed_thread' && !automation.threadId

  const toggleRuns = () => {
    const next = !expanded
    setExpanded(next)
    if (next) void loadRuns(automation.id)
  }

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="space-y-2.5 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-sm font-semibold text-foreground">{automation.name}</h3>
              <Badge variant="outline" className="font-mono text-[11px]">
                <Clock className="mr-1 size-3" />
                {automation.schedule}
              </Badge>
              <Badge variant="neutral" className="text-[11px]">
                {automation.runContext === 'fixed_thread'
                  ? (threadTitle ?? t('automations.fixedThread', 'Fixed thread'))
                  : t('automations.newThread', 'Independent thread')}
              </Badge>
              {(setupRequired || missingThread) && (
                <Badge variant="outline" className="text-[11px] text-destructive">
                  {t('automations.setupRequired', 'Set up run context')}
                </Badge>
              )}
              {automation.createdBy === 'agent' && (
                <Badge variant="outline" className="text-[11px] text-muted-foreground">
                  <Bot className="mr-1 size-3" />
                  MCP
                </Badge>
              )}
            </div>
            <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
              {automation.prompt}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  disabled={busy || isRunning || setupRequired || missingThread}
                  aria-label={t('automations.runNow', 'Run now')}
                  onClick={async () => {
                    setBusy(true)
                    try {
                      await runNow(automation.id)
                      setExpanded(true)
                    } finally {
                      setBusy(false)
                    }
                  }}
                >
                  {isRunning ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Play className="size-3.5" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('automations.runNow', 'Run now')}</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('automations.edit', 'Edit')}
                  onClick={() => onEdit(automation)}
                >
                  <Pencil className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('automations.edit', 'Edit')}</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  disabled={busy}
                  aria-label={t('automations.delete', 'Delete')}
                  onClick={async () => {
                    setBusy(true)
                    try {
                      await deleteAutomation(automation.id)
                    } finally {
                      setBusy(false)
                    }
                  }}
                >
                  <Trash2 className="size-3.5 text-muted-foreground hover:text-destructive" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('automations.delete', 'Delete')}</TooltipContent>
            </Tooltip>

            <Switch
              checked={automation.enabled}
              disabled={setupRequired || missingThread}
              onCheckedChange={(checked) =>
                void updateAutomation(automation.id, { enabled: checked })
              }
              aria-label={t('automations.toggleEnabled', 'Toggle automation')}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-muted-foreground">
          <div className="flex flex-wrap items-center gap-3 tabular-nums">
            <span>
              {t('automations.nextRun', 'Next run')}:{' '}
              {automation.nextRunAt
                ? formatMessageTimestamp(automation.nextRunAt, locale)
                : t('automations.paused', 'Paused')}
            </span>
            {automation.lastRunAt && (
              <span>
                {t('automations.lastRun', 'Last run')}:{' '}
                {formatMessageTimestamp(automation.lastRunAt, locale)}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={toggleRuns}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground transition hover:text-foreground"
          >
            {expanded ? (
              <ChevronDown className="size-3.5" />
            ) : (
              <ChevronRight className="size-3.5" />
            )}
            <span>{t('automations.history', 'Run history')}</span>
          </button>
        </div>
      </div>

      {expanded && <AutomationRunsPanel runs={runs} projectId={automation.projectId ?? ''} />}
    </div>
  )
}
