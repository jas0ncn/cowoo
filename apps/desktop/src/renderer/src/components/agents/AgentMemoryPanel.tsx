import { FileText } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { MEMORY_INDEX, useMemoryFile } from './use-memory-file'

const displayName = (file: string) => (file === MEMORY_INDEX ? MEMORY_INDEX : `${file}.md`)

export function AgentMemoryPanel({ agentId }: { readonly agentId: string }) {
  const { t } = useTranslation()
  const memory = useMemoryFile(agentId)
  const statusLabel = {
    idle: '',
    loading: t('common.loading', 'Loading'),
    saving: t('memory.saving', 'Saving…'),
    saved: t('memory.saved', 'Saved'),
    conflict: '',
    error: t('memory.saveError', 'Save failed')
  }[memory.status]

  return (
    <div className="flex h-full min-h-0 gap-3">
      <nav aria-label={t('agent.tabMemory', 'Memory')} className="w-36 shrink-0 overflow-y-auto">
        <ul className="space-y-0.5">
          {[MEMORY_INDEX, ...memory.topics].map((file) => (
            <li key={file}>
              <button
                type="button"
                aria-current={file === memory.file ? 'page' : undefined}
                onClick={() => void memory.select(file)}
                className={cn(
                  'flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left font-mono text-[11px] transition',
                  file === memory.file
                    ? 'bg-muted text-foreground'
                    : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                )}
              >
                <FileText aria-hidden="true" className="size-3 shrink-0 opacity-70" />
                <span className="truncate">{displayName(file)}</span>
              </button>
            </li>
          ))}
        </ul>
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
