import type { MessageFolderAttachment } from '@cowoo/shared'
import { Check, Copy, Folder, FolderOpen, FolderX } from 'lucide-react'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatFolderParentDisplay, useUserHomeDir } from '@/lib/user-home-dir'
import type { TranslateFn } from './composer-attachment-ingest'
import { formatFolderCountLabel } from './composer-folder-ingest'
import { revealLabelKey } from './file-attachment-meta'

const ACTION_BUTTON_CLASS =
  'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring'

const UNAVAILABLE_CODES = new Set(['not_found', 'permission_denied', 'not_a_directory'])

export const MessageFolderCard = memo(function MessageFolderCard({
  attachment
}: {
  readonly attachment: MessageFolderAttachment
}) {
  const { t } = useTranslation()
  const homeDir = useUserHomeDir()
  const [missing, setMissing] = useState(false)
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const translate = useCallback<TranslateFn>(
    (key, defaultValue, params) => t(key, { defaultValue, ...params }),
    [t]
  )

  const canOpenInFileManager = typeof window.cowooDesktop?.openInFileManager === 'function'
  const revealLabel = t(revealLabelKey(window.cowooDesktop?.platform), 'Reveal in Finder')
  const copyLabel = copied
    ? t('attachments.pathCopied', 'Path copied')
    : t('attachments.copyPath', 'Copy path')

  const copyPath = useCallback(() => {
    void navigator.clipboard?.writeText(attachment.path).catch(() => undefined)
    setCopied(true)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      setCopied(false)
      timerRef.current = null
    }, 1500)
  }, [attachment.path])

  const openFolder = useCallback(
    async (mode: 'open_dir' | 'reveal') => {
      const opener = window.cowooDesktop?.openInFileManager
      if (!opener) {
        copyPath()
        return
      }
      const result = await opener({ path: attachment.path, mode }).catch(() => null)
      if (!result || (!result.ok && UNAVAILABLE_CODES.has(result.code))) {
        setMissing(true)
      }
    },
    [attachment.path, copyPath]
  )

  const parentDisplay = formatFolderParentDisplay(attachment.path, homeDir)
  const countLabel = formatFolderCountLabel(
    translate,
    attachment.entryCount,
    attachment.entryCountTruncated
  )
  const locationLabel = parentDisplay || t('attachments.localFolderBadge', 'Local folder')
  const secondaryText = missing
    ? t('attachments.folderUnavailable', 'Folder unavailable')
    : countLabel
      ? `${locationLabel} · ${countLabel}`
      : locationLabel
  const clickHint = canOpenInFileManager
    ? t('attachments.clickToOpenFolder', 'Click to open folder')
    : t('attachments.clickToCopyPath', 'Click to copy path')

  return (
    <div
      className={`group relative flex min-w-[176px] max-w-[260px] items-center gap-1 rounded-xl border pr-1.5 transition ${
        missing
          ? 'border-dashed border-border/80 bg-background/50 opacity-80'
          : 'border-border/80 bg-card/90 hover:border-border hover:bg-card'
      }`}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            disabled={missing && canOpenInFileManager}
            onClick={() => void openFolder('open_dir')}
            className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2.5 py-2 text-left focus-visible:outline-2 focus-visible:outline-ring ${
              missing && canOpenInFileManager ? 'cursor-not-allowed' : 'cursor-pointer'
            }`}
          >
            <div
              className={`flex size-8 shrink-0 items-center justify-center rounded-lg border ${
                missing
                  ? 'border-status-attention/30 bg-status-attention/10 text-status-attention'
                  : 'border-brand/20 bg-brand-soft text-brand-text'
              }`}
            >
              {missing ? <FolderX className="size-4" /> : <Folder className="size-4" />}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium text-foreground">{attachment.name}</p>
              <p
                className={`truncate text-[11px] tabular-nums ${
                  missing ? 'text-status-attention' : 'text-muted-foreground'
                }`}
              >
                {secondaryText}
              </p>
            </div>
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-72">
          <p className="break-all font-medium">{attachment.name}</p>
          <p className="mt-0.5 break-all font-mono text-[11px] text-muted-foreground">
            {attachment.path}
          </p>
          {attachment.isSymlink && attachment.resolvedPath && (
            <p className="mt-0.5 break-all font-mono text-[11px] text-muted-foreground">
              → {attachment.resolvedPath}
            </p>
          )}
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {countLabel ? `${countLabel} · ${clickHint}` : clickHint}
          </p>
        </TooltipContent>
      </Tooltip>

      <div className="flex shrink-0 items-center gap-0.5">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={copyLabel}
              onClick={copyPath}
              className={
                copied
                  ? 'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-brand-text opacity-100 transition hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring'
                  : ACTION_BUTTON_CLASS
              }
            >
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            </button>
          </TooltipTrigger>
          <TooltipContent side="top">{copyLabel}</TooltipContent>
        </Tooltip>
        {canOpenInFileManager && !missing && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label={revealLabel}
                onClick={() => void openFolder('reveal')}
                className={ACTION_BUTTON_CLASS}
              >
                <FolderOpen className="size-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top">{revealLabel}</TooltipContent>
          </Tooltip>
        )}
      </div>
    </div>
  )
})
