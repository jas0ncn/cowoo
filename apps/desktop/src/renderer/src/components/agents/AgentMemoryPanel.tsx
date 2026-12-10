import { FileText, Map as MapIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { isDomainMapStale } from '@/components/growth/growth-helpers'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useGrowthEventsStore } from '@/state/growth-events-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import {
  isStructuredMemoryTopic,
  MEMORY_INDEX,
  MEMORY_INDEX_MAX_LINES,
  STRUCTURED_MEMORY_TOPICS,
  useMemoryFile
} from './use-memory-file'

const displayName = (file: string) => (file === MEMORY_INDEX ? MEMORY_INDEX : `${file}.md`)

interface AgentMemoryPanelProps {
  readonly agentId: string
  readonly projectId?: string
}

export function AgentMemoryPanel({ agentId, projectId }: AgentMemoryPanelProps) {
  const { t } = useTranslation()
  const memory = useMemoryFile(agentId)
  const freshness = useGrowthEventsStore((s) =>
    projectId ? (s.freshnessByProject[projectId] ?? null) : null
  )
  const domainMapStale = isDomainMapStale(freshness)
  const statusLabel = {
    idle: '',
    loading: t('common.loading', 'Loading'),
    saving: t('memory.saving', 'Saving…'),
    saved: t('memory.saved', 'Saved'),
    conflict: '',
    error: t('memory.saveError', 'Save failed')
  }[memory.status]

  const topicFiles = memory.topics.filter((topic) => !isStructuredMemoryTopic(topic))
  const lineMeterColor =
    memory.indexLineCount > MEMORY_INDEX_MAX_LINES
      ? 'text-destructive'
      : memory.indexLineCount >= 100
        ? 'text-status-attention'
        : 'text-muted-foreground'

  const renderFileButton = (file: string, dimmed = false) => (
    <button
      type="button"
      aria-current={file === memory.file ? 'page' : undefined}
      onClick={() => void memory.select(file)}
      className={cn(
        'flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left font-mono text-[11px] transition',
        file === memory.file
          ? 'bg-muted text-foreground'
          : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
        dimmed && file !== memory.file && 'opacity-70'
      )}
    >
      <FileText aria-hidden="true" className="size-3 shrink-0 opacity-70" />
      <span className="truncate">{displayName(file)}</span>
    </button>
  )

  return (
    <div className="flex h-full min-h-0 gap-3">
      <nav
        aria-label={t('agent.tabMemory', 'Memory')}
        className="w-44 shrink-0 space-y-3 overflow-y-auto pr-0.5"
      >
        <div className="space-y-1">
          <div className="px-2 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
            {t('memory.coreGroup', 'Core')}
          </div>
          {renderFileButton(MEMORY_INDEX)}
          <div className={cn('px-2 text-[10px] tabular-nums', lineMeterColor)}>
            {t('memory.lineCountMeter', {
              count: memory.indexLineCount,
              max: MEMORY_INDEX_MAX_LINES,
              defaultValue: '{{count}} / {{max}} lines'
            })}
          </div>
          {projectId && (
            <button
              type="button"
              onClick={() => useUiShellStore.getState().openDomainMap(projectId)}
              className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left font-mono text-[11px] text-muted-foreground transition hover:bg-muted/60 hover:text-foreground"
            >
              <MapIcon aria-hidden="true" className="size-3 shrink-0 opacity-70" />
              <span className="truncate">DOMAIN_MAP.md</span>
              {domainMapStale && (
                <span
                  aria-hidden="true"
                  className="ml-auto size-1.5 rounded-full bg-status-attention"
                />
              )}
            </button>
          )}
        </div>

        <div className="space-y-1">
          <div className="px-2 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
            {t('memory.structuredGroup', 'Structured')}
          </div>
          <ul className="space-y-0.5">
            {STRUCTURED_MEMORY_TOPICS.map((topic) => (
              <li key={topic}>{renderFileButton(topic, !memory.topics.includes(topic))}</li>
            ))}
          </ul>
        </div>

        <div className="space-y-1">
          <div className="px-2 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
            {t('memory.topicsGroup', 'Topics')}
          </div>
          {topicFiles.length === 0 ? (
            <p className="px-2 text-[11px] text-muted-foreground/75">
              {t('memory.topicsEmpty', 'No topic notes yet')}
            </p>
          ) : (
            <ul className="space-y-0.5">
              {topicFiles.map((file) => (
                <li key={file}>{renderFileButton(file)}</li>
              ))}
            </ul>
          )}
        </div>
      </nav>

      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex h-5 items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <span className="truncate font-mono">memory/{displayName(memory.file)}</span>
          <span
            aria-live="polite"
            className={cn('shrink-0', memory.status === 'error' && 'text-destructive')}
          >
            {statusLabel}
          </span>
        </div>
        {memory.status === 'conflict' && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-status-attention/10 px-2.5 py-1.5 text-xs text-foreground"
          >
            <span>{t('memory.conflict', 'This file changed while you were editing it.')}</span>
            <span className="flex gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => void memory.loadLatest()}
              >
                {t('memory.loadLatest', 'Load latest')}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => void memory.overwrite()}
              >
                {t('memory.keepMine', 'Keep my edits')}
              </Button>
            </span>
          </div>
        )}
        <textarea
          aria-label={`memory/${displayName(memory.file)}`}
          disabled={!memory.canEdit}
          className="min-h-0 flex-1 resize-none rounded-lg bg-muted/40 p-3 font-mono text-xs leading-relaxed focus-visible:outline-2 focus-visible:outline-ring"
          value={memory.draft}
          onChange={(event) => memory.edit(event.target.value)}
        />
        {memory.error && (
          <p role="alert" className="text-xs text-destructive">
            {memory.error}
          </p>
        )}
      </div>
    </div>
  )
}
