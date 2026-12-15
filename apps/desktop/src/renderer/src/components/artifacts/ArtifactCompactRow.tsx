import { artifactTurnKey, type ThreadArtifact } from '@cowoo/shared'
import { Check, CornerDownLeft, FolderOpen, MessageSquare, RotateCcw, X } from 'lucide-react'
import type { MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useOpenInFileManager } from '@/components/files/use-open-in-file-manager'
import { fileManagerActionLabel } from '@/components/files/file-manager-labels'
import { cn } from '@/lib/class-names'
import type { ArtifactActorLabel } from './artifact-labels'
import { artifactCategoryLabel } from './artifact-labels'

export function ArtifactCompactRow({
  artifact,
  active,
  selected,
  selecting,
  archived,
  highlight,
  actorLabel,
  onOpen,
  onDismiss,
  onReference
}: {
  artifact: ThreadArtifact
  active: boolean
  selected: boolean
  selecting: boolean
  archived: boolean
  highlight: boolean
  actorLabel: ArtifactActorLabel
  onOpen(event: MouseEvent, pin: boolean): void
  onDismiss(): void
  onReference(ask: boolean): void
}) {
  const { t, i18n } = useTranslation()
  const reveal = useOpenInFileManager()
  const removed = artifact.status === 'deleted'
  const updated =
    new Set(
      artifact.lineage.map((event) =>
        artifactTurnKey(event.turnId, event.authorKind, event.occurredAt)
      )
    ).size > 1
  const time = new Intl.DateTimeFormat(i18n.language, { hour: 'numeric', minute: '2-digit' })
  const size = new Intl.NumberFormat(i18n.language, {
    style: 'unit',
    unit: artifact.sizeBytes < 1024 ? 'byte' : 'kilobyte',
    maximumFractionDigits: 1
  }).format(artifact.sizeBytes < 1024 ? artifact.sizeBytes : artifact.sizeBytes / 1024)
  const addLabel = t('artifacts.addToChat')
  const askLabel = t('artifacts.ask')
  const revealLabel = fileManagerActionLabel(t, 'reveal')
  return (
    <div
      id={`artifact-row-${artifact.id}`}
      className={cn(
        'group flex h-[29px] min-w-0 items-center rounded-md px-0.5 hover:bg-accent focus-within:bg-accent',
        (active || selected || highlight) && 'bg-brand-soft',
        (selected || highlight) && 'ring-1 ring-inset ring-brand-text/60'
      )}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="xs"
            aria-pressed={selecting && !removed ? selected : undefined}
            aria-current={active ? 'true' : undefined}
            aria-label={artifact.fileName}
            className="h-full min-w-0 flex-1 justify-start gap-1.5 px-1 hover:bg-transparent"
            onMouseDown={(event) => {
              if (event.shiftKey) event.preventDefault()
            }}
            onClick={(event) => {
              if (!removed || (!selecting && !event.shiftKey && !event.metaKey && !event.ctrlKey))
                onOpen(event, false)
            }}
            onDoubleClick={(event) => {
              if (!removed && !selecting) onOpen(event, true)
            }}
          >
            {selecting && !removed && (
              <span
                className={cn(
                  'grid size-3 shrink-0 place-items-center rounded-sm border border-input',
                  selected && 'border-primary bg-primary text-primary-foreground'
                )}
              >
                {selected && <Check className="size-2.5!" />}
              </span>
            )}
            <ArtifactExtension artifact={artifact} />
            <span
              className={cn(
                'min-w-0 truncate text-xs',
                removed && 'text-muted-foreground line-through'
              )}
            >
              {artifact.fileName}
            </span>
            {updated && (
              <RotateCcw
                className="size-3! shrink-0 text-brand-text"
                aria-label={t('artifacts.updated')}
              />
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="left" className="max-w-64 space-y-1.5 break-all">
          <p className="font-mono">{artifact.displayPath}</p>
          <p>
            {artifactCategoryLabel(t, artifact.category)} · {size}
          </p>
          <ol className="space-y-0.5 text-[11px]">
            {artifact.lineage.slice(-8).map((event) => (
              <li key={event.id}>
                {t(`artifactLineage.${event.action}`, {
                  actor: actorLabel(event.authorKind, event.agentId),
                  time: time.format(event.occurredAt)
                })}
              </li>
            ))}
          </ol>
        </TooltipContent>
      </Tooltip>
      {removed ? (
        <>
          <span className="text-[10px] text-muted-foreground">{t('artifacts.removed')}</span>
          {!archived && (
            <Button
              variant="ghost"
              size="icon-xs"
              title={t('artifacts.dismiss')}
              aria-label={t('artifacts.dismiss')}
              onClick={onDismiss}
            >
              <X />
            </Button>
          )}
        </>
      ) : (
        <>
          <div
            className={cn(
              'flex max-w-24 items-center gap-1 pr-1 text-[10px] text-muted-foreground',
              !selecting &&
                (!archived || window.cowooDesktop?.openInFileManager) &&
                'group-hover:hidden group-focus-within:hidden'
            )}
          >
            <span className="truncate">{artifact.directory}</span>
            <span
              title={t(artifact.status === 'added' ? 'artifacts.added' : 'artifacts.updated')}
              className={cn(
                'w-3 shrink-0 text-center font-mono font-semibold',
                artifact.status === 'added' ? 'text-status-ready' : 'text-brand-text'
              )}
            >
              {artifact.status === 'added' ? 'A' : 'M'}
            </span>
          </div>
          {!selecting && (
            <div className="hidden shrink-0 items-center group-hover:flex group-focus-within:flex">
              {!archived && (
                <>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    title={addLabel}
                    aria-label={addLabel}
                    onClick={() => onReference(false)}
                  >
                    <CornerDownLeft />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    title={askLabel}
                    aria-label={askLabel}
                    onClick={() => onReference(true)}
                  >
                    <MessageSquare />
                  </Button>
                </>
              )}
              {window.cowooDesktop?.openInFileManager && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  title={revealLabel}
                  aria-label={revealLabel}
                  onClick={() =>
                    void reveal({
                      workspace: artifact,
                      path: artifact.logicalPath,
                      displayPath: artifact.displayPath,
                      mode: 'reveal'
                    })
                  }
                >
                  <FolderOpen />
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}

export function ArtifactExtension({ artifact }: { artifact: ThreadArtifact }) {
  return (
    <span
      className={`ft-${artifact.category} inline-flex h-[18px] w-7 shrink-0 items-center justify-center rounded-sm font-mono text-[8px] font-bold`}
    >
      {artifact.extension.slice(1).toUpperCase().slice(0, 5)}
    </span>
  )
}
