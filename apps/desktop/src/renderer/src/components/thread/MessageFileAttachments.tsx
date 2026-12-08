import {
  isImageAttachment,
  MAX_PREVIEWABLE_TEXT_BYTES,
  type MessageAttachment,
  type MessageFileAttachment
} from '@cowoo/shared'
import { FileCode2, FileWarning, FolderOpen } from 'lucide-react'
import { memo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import {
  fileAttachmentIcon,
  fileTypeBadge,
  formatFileSize,
  revealLabelKey,
  splitFileName
} from './file-attachment-meta'

type AttachmentMeta = { id: string; path: string; size: number }

async function fetchAttachmentMeta(
  threadId: string,
  attachmentId: string
): Promise<AttachmentMeta | null> {
  const daemon = useWorkspaceStore.getState().daemon
  if (!daemon) return null
  const res = await fetch(
    `http://${daemon.host}:${daemon.port}/api/threads/${threadId}/attachments/${attachmentId}/meta`,
    { headers: { Authorization: `Bearer ${daemon.token}` } }
  )
  if (!res.ok) return null
  return (await res.json()) as AttachmentMeta
}

const MessageFileCard = memo(function MessageFileCard({
  projectId,
  threadId,
  attachment
}: {
  readonly projectId: string
  readonly threadId: string
  readonly attachment: MessageFileAttachment
}) {
  const { t } = useTranslation()
  const [missing, setMissing] = useState(false)
  const { stem, ext } = splitFileName(attachment.name)
  const TypeIcon = fileAttachmentIcon(attachment.name)
  const Icon = missing ? FileWarning : TypeIcon
  const previewable = attachment.isText === true && attachment.size <= MAX_PREVIEWABLE_TEXT_BYTES
  const revealLabel = t(revealLabelKey(window.cowooDesktop?.platform), 'Reveal in Finder')

  async function openOrReveal(): Promise<void> {
    const meta = await fetchAttachmentMeta(threadId, attachment.id)
    if (!meta) {
      setMissing(true)
      return
    }
    if (previewable) {
      useUiShellStore.getState().openTool({
        kind: 'file',
        projectId,
        threadId,
        path: meta.path,
        workspacePath: null,
        displayName: attachment.name
      })
      return
    }
    const ok = await window.cowooDesktop?.revealInFileManager(meta.path)
    if (!ok) setMissing(true)
  }

  async function revealOnly(event: React.MouseEvent): Promise<void> {
    event.stopPropagation()
    const meta = await fetchAttachmentMeta(threadId, attachment.id)
    if (!meta) {
      setMissing(true)
      return
    }
    const ok = await window.cowooDesktop?.revealInFileManager(meta.path)
    if (!ok) setMissing(true)
  }

  return (
    <button
      type="button"
      disabled={missing}
      onClick={() => void openOrReveal()}
      className={`group relative flex min-w-[176px] max-w-[260px] items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition focus-visible:outline-2 focus-visible:outline-ring ${
        missing
          ? 'cursor-not-allowed border-dashed border-border/80 bg-background/50 opacity-75'
          : 'border-border/80 bg-card/90 hover:border-border hover:bg-card'
      }`}
    >
      <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/50 bg-muted/65">
        <Icon
          className={`size-4 ${
            missing
              ? 'text-status-attention'
              : TypeIcon === FileCode2
                ? 'text-brand-text'
                : 'text-muted-foreground'
          }`}
        />
      </div>
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-baseline text-xs font-medium text-foreground">
          <span className="truncate">{stem}</span>
          <span className="shrink-0">{ext}</span>
        </p>
        <p className="truncate text-[11px] text-muted-foreground tabular-nums">
          {missing
            ? t('attachments.unavailable', 'File unavailable')
            : `${fileTypeBadge(attachment.name, attachment.mimeType)} · ${formatFileSize(attachment.size)}`}
        </p>
      </div>
      {!missing && previewable && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              role="button"
              tabIndex={0}
              aria-label={revealLabel}
              onClick={(event) => void revealOnly(event)}
              className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100 hover:bg-accent hover:text-foreground"
            >
              <FolderOpen className="size-3.5" />
            </span>
          </TooltipTrigger>
          <TooltipContent side="top">{revealLabel}</TooltipContent>
        </Tooltip>
      )}
      {!missing && !previewable && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="shrink-0 text-muted-foreground/70 transition group-hover:text-foreground">
              <FolderOpen className="size-3.5" />
            </span>
          </TooltipTrigger>
          <TooltipContent side="top">
            {`${attachment.name} · ${formatFileSize(attachment.size)} — ${revealLabel}`}
          </TooltipContent>
        </Tooltip>
      )}
    </button>
  )
})

export const MessageFileAttachments = memo(function MessageFileAttachments({
  projectId,
  threadId,
  attachments
}: {
  readonly projectId: string
  readonly threadId: string
  readonly attachments: readonly MessageAttachment[]
}) {
  const files = attachments.filter(
    (item): item is MessageFileAttachment => !isImageAttachment(item)
  )
  if (files.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2">
      {files.map((attachment) => (
        <MessageFileCard
          key={attachment.id}
          projectId={projectId}
          threadId={threadId}
          attachment={attachment}
        />
      ))}
    </div>
  )
})
