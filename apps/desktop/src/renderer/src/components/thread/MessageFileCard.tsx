import { conversationApiPath } from '@/lib/daemon-client'
import {
  isLocalHtmlFilePath,
  isPdfAttachment,
  MAX_PDF_PREVIEW_BYTES,
  MAX_PREVIEWABLE_TEXT_BYTES,
  type MessageFileAttachment
} from '@cowoo/shared'
import { FileCode2, FileWarning } from 'lucide-react'
import { memo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isDesktopFileManagerAvailable } from '@/components/files/file-manager-labels'
import { isDesktopHtmlBrowserAvailable } from '@/components/files/html-browser-labels'
import {
  isDesktopDefaultAppAvailable,
  useOpenInDefaultApp
} from '@/components/files/use-open-in-default-app'
import { useOpenHtmlInBrowser } from '@/components/files/use-open-html-in-browser'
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
import { MessageFileCardActions } from './MessageFileCardActions'

type AttachmentMeta = { id: string; path: string; size: number }

async function fetchAttachmentMeta(
  threadId: string,
  attachmentId: string
): Promise<AttachmentMeta | null> {
  const daemon = useWorkspaceStore.getState().daemon
  if (!daemon) return null
  const res = await fetch(
    `http://${daemon.host}:${daemon.port}${conversationApiPath(threadId)}/attachments/${attachmentId}/meta`,
    { headers: { Authorization: `Bearer ${daemon.token}` } }
  )
  if (!res.ok) return null
  return (await res.json()) as AttachmentMeta
}

export const MessageFileCard = memo(function MessageFileCard({
  projectId,
  threadId,
  attachment
}: {
  readonly projectId: string | null
  readonly threadId: string
  readonly attachment: MessageFileAttachment
}) {
  const { t } = useTranslation()
  const openHtmlInBrowser = useOpenHtmlInBrowser()
  const openInDefaultApp = useOpenInDefaultApp()
  const [missing, setMissing] = useState(false)
  const { stem, ext } = splitFileName(attachment.name)
  const TypeIcon = fileAttachmentIcon(attachment.name)
  const Icon = missing ? FileWarning : TypeIcon
  const isPdf = isPdfAttachment(attachment.name, attachment.mimeType)
  const previewable = Boolean(projectId) && (
    (attachment.isText === true && attachment.size <= MAX_PREVIEWABLE_TEXT_BYTES) ||
    (isPdf && attachment.size <= MAX_PDF_PREVIEW_BYTES))
  const isHtml = isLocalHtmlFilePath(attachment.name)
  const canOpenInBrowser = Boolean(projectId) && isHtml && isDesktopHtmlBrowserAvailable()
  const canOpenDefaultApp = Boolean(projectId) && isPdf && isDesktopDefaultAppAvailable()
  const canReveal = isDesktopFileManagerAvailable()
  const revealLabel = t(revealLabelKey(window.cowooDesktop?.platform), 'Reveal in Finder')

  async function launchHtmlInBrowser(): Promise<void> {
    if (!projectId) return
    const meta = await fetchAttachmentMeta(threadId, attachment.id)
    if (!meta) return setMissing(true)
    const result = await openHtmlInBrowser({
      workspace: { projectId, threadId },
      path: meta.path,
      localPath: meta.path,
      displayPath: attachment.name
    })
    if (!result.ok && result.code === 'not_found') setMissing(true)
  }

  async function openOrReveal(event: React.MouseEvent): Promise<void> {
    if (projectId && isPdf && previewable) {
      useUiShellStore.getState().openTool({
        kind: 'file',
        projectId,
        threadId,
        path: `attachment://${threadId}/${attachment.id}`,
        workspacePath: null,
        displayName: attachment.name,
        attachmentId: attachment.id
      })
      return
    }
    if (canOpenInBrowser && (!previewable || event.shiftKey)) {
      await launchHtmlInBrowser()
      return
    }
    const meta = await fetchAttachmentMeta(threadId, attachment.id)
    if (!meta) return setMissing(true)
    if (projectId && previewable) {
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
    if (!(await window.cowooDesktop?.revealInFileManager?.(meta.path))) setMissing(true)
  }

  async function revealOnly(event: React.MouseEvent | React.KeyboardEvent): Promise<void> {
    event.stopPropagation()
    const meta = await fetchAttachmentMeta(threadId, attachment.id)
    if (!meta || !(await window.cowooDesktop?.revealInFileManager?.(meta.path))) setMissing(true)
  }

  function handleOpenDefaultApp(event: React.MouseEvent | React.KeyboardEvent): void {
    event.stopPropagation()
    void openInDefaultApp({
      kind: 'attachment',
      threadId,
      attachmentId: attachment.id,
      displayPath: attachment.name
    }).then((res) => {
      if (!res.ok && res.code === 'not_found') setMissing(true)
    })
  }

  function handleOpenInBrowserAction(event: React.MouseEvent | React.KeyboardEvent): void {
    event.stopPropagation()
    void launchHtmlInBrowser()
  }

  const card = (
    <button
      type="button"
      disabled={missing}
      onClick={(event) => void openOrReveal(event)}
      className={`group relative flex min-w-[176px] ${
        previewable && isHtml ? 'max-w-[288px]' : 'max-w-[260px]'
      } items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition focus-visible:outline-2 focus-visible:outline-ring ${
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
      {!missing && (
        <MessageFileCardActions
          name={attachment.name}
          size={attachment.size}
          previewable={previewable}
          isHtml={isHtml}
          canOpenInBrowser={canOpenInBrowser}
          canOpenDefaultApp={canOpenDefaultApp}
          canReveal={canReveal}
          revealLabel={revealLabel}
          onOpenInBrowser={handleOpenInBrowserAction}
          onOpenDefaultApp={handleOpenDefaultApp}
          onRevealOnly={(event) => void revealOnly(event)}
        />
      )}
    </button>
  )

  if (!missing && previewable && canOpenInBrowser) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>{card}</TooltipTrigger>
        <TooltipContent side="top" className="max-w-[min(20rem,calc(100vw-1rem))] break-all">
          <p>{attachment.name}</p>
          <p className="mt-0.5 text-[11px] opacity-80">
            {t('htmlPreview.linkTooltipHint', 'Click to preview · Shift-click to open in browser')}
          </p>
        </TooltipContent>
      </Tooltip>
    )
  }

  return card
})
