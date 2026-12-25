import { isPdfAttachment } from '@cowoo/shared'
import { FileCode2, X } from 'lucide-react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type {
  PendingComposerAttachment,
  PendingComposerFileAttachment
} from '@/state/composer-attachments-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import {
  fileAttachmentIcon,
  fileTypeBadge,
  formatFileSize,
  hasDuplicateBasename,
  splitFileName
} from './file-attachment-meta'

export const ComposerFileCard = memo(function ComposerFileCard({
  projectId,
  threadId,
  draftKey,
  item,
  items,
  submitting,
  onRemove
}: {
  readonly projectId?: string
  readonly threadId?: string
  readonly draftKey?: string
  readonly item: PendingComposerFileAttachment
  readonly items: readonly PendingComposerAttachment[]
  readonly submitting: boolean
  onRemove(localId: string): void
}) {
  const { t } = useTranslation()
  const { stem, ext } = splitFileName(item.name)
  const Icon = fileAttachmentIcon(item.name)
  const duplicate = hasDuplicateBasename(items, item.name)
  const badge =
    duplicate && item.parentDir ? `${item.parentDir}/` : fileTypeBadge(item.name, item.mimeType)
  const meta = `${badge} · ${formatFileSize(item.size)}`
  const typeLabel =
    item.mimeType.startsWith('text/') || item.kind === 'file'
      ? item.mimeType || 'file'
      : item.mimeType
  const canPreviewPdf =
    !submitting && Boolean(projectId && draftKey) && isPdfAttachment(item.name, item.mimeType)

  const openDraftPdf = () => {
    if (!canPreviewPdf || !projectId || !draftKey) return
    useUiShellStore.getState().openTool({
      kind: 'file',
      projectId,
      threadId: threadId || null,
      path: `draft-pdf://${draftKey}/${item.localId}`,
      workspacePath: null,
      displayName: item.name,
      draftAttachment: { draftKey, localId: item.localId }
    })
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          role={canPreviewPdf ? 'button' : undefined}
          tabIndex={canPreviewPdf ? 0 : undefined}
          onClick={canPreviewPdf ? openDraftPdf : undefined}
          onKeyDown={
            canPreviewPdf
              ? (event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    openDraftPdf()
                  }
                }
              : undefined
          }
          className={`group relative flex h-11 min-w-[152px] max-w-[228px] items-center gap-2 rounded-xl border border-border bg-muted/45 py-1.5 pr-1.5 pl-2 transition hover:bg-muted/70 ${
            canPreviewPdf ? 'cursor-pointer focus-visible:outline-2 focus-visible:outline-ring' : ''
          }`}
        >
          <div className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-card">
            <Icon
              className={`size-3.5 ${Icon === FileCode2 ? 'text-brand-text' : 'text-muted-foreground'}`}
            />
          </div>
          <div className="min-w-0 flex-1">
            <span className="flex min-w-0 items-baseline text-xs font-medium leading-tight text-foreground">
              <span className="truncate">{stem}</span>
              <span className="shrink-0">{ext}</span>
            </span>
            <p className="truncate text-[10.5px] leading-tight text-muted-foreground tabular-nums">
              {meta}
            </p>
          </div>
          {!submitting && (
            <button
              type="button"
              aria-label={t('attachments.removeFile', 'Remove {{name}}', { name: item.name })}
              onClick={(event) => {
                event.stopPropagation()
                onRemove(item.localId)
              }}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-64">
        <p className="break-all font-medium">{item.name}</p>
        {(duplicate || stem.length > 18) && item.localPath && (
          <p className="mt-0.5 break-all text-[11px] text-muted-foreground">
            {item.localPath.split(/[\\/]/).slice(-2).join('/')}
          </p>
        )}
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          {formatFileSize(item.size)} · {typeLabel}
        </p>
      </TooltipContent>
    </Tooltip>
  )
})
