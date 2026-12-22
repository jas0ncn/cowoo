import { Folder, FolderX, X } from 'lucide-react'
import { memo, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type {
  PendingComposerAttachment,
  PendingComposerFolderAttachment
} from '@/state/composer-attachments-store'
import type { TranslateFn } from './composer-attachment-ingest'
import { formatFolderCountLabel } from './composer-folder-ingest'
import { hasDuplicateBasename } from './file-attachment-meta'

export const ComposerFolderCard = memo(function ComposerFolderCard({
  item,
  items,
  submitting,
  onRemove
}: {
  readonly item: PendingComposerFolderAttachment
  readonly items: readonly PendingComposerAttachment[]
  readonly submitting: boolean
  onRemove(localId: string): void
}) {
  const { t } = useTranslation()
  const translate = useCallback<TranslateFn>(
    (key, defaultValue, params) => t(key, { defaultValue, ...params }),
    [t]
  )
  const invalid = Boolean(item.invalid)
  const duplicate = hasDuplicateBasename(items, item.name)
  const countLabel = formatFolderCountLabel(translate, item.entryCount, item.entryCountTruncated)
  const prefix =
    duplicate && item.parentDir ? `${item.parentDir}/` : t('attachments.folderBadge', 'Folder')
  const meta = invalid
    ? t('attachments.folderInvalidDraft', 'Folder unavailable')
    : countLabel
      ? `${prefix} · ${countLabel}`
      : prefix

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          className={`group relative flex h-11 min-w-[160px] max-w-[240px] items-center gap-2 rounded-xl border py-1.5 pr-1.5 pl-2 transition ${
            invalid
              ? 'border-dashed border-border/80 bg-background/50 opacity-85'
              : 'border-border bg-muted/45 hover:bg-muted/70'
          }`}
        >
          <div
            className={`flex size-7 shrink-0 items-center justify-center rounded-lg border ${
              invalid
                ? 'border-status-attention/30 bg-status-attention/10 text-status-attention'
                : 'border-brand/20 bg-brand-soft text-brand-text'
            }`}
          >
            {invalid ? <FolderX className="size-3.5" /> : <Folder className="size-3.5" />}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium leading-tight text-foreground">
              {item.name}
            </p>
            <p
              className={`truncate text-[10.5px] leading-tight tabular-nums ${
                invalid ? 'text-status-attention' : 'text-muted-foreground'
              }`}
            >
              {meta}
            </p>
          </div>
          {!submitting && (
            <button
              type="button"
              aria-label={t('attachments.removeFile', 'Remove {{name}}', { name: item.name })}
              onClick={() => onRemove(item.localId)}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-72">
        <p className="break-all font-medium">{item.name}</p>
        <p className="mt-0.5 break-all font-mono text-[11px] text-muted-foreground">{item.path}</p>
        {item.isSymlink && item.resolvedPath && (
          <p className="mt-0.5 break-all font-mono text-[11px] text-muted-foreground">
            → {item.resolvedPath}
          </p>
        )}
        <p className="mt-0.5 text-[11px] text-muted-foreground">{meta}</p>
      </TooltipContent>
    </Tooltip>
  )
})
