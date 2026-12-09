import { Check, Clock, Copy, GitCommitHorizontal } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GitBlameHoverTarget } from './git-blame-extension'
import {
  authorInitials,
  formatAbsoluteBlameTime,
  formatRelativeBlameTime
} from './git-blame-format'

const CARD_WIDTH = 340
const VIEWPORT_MARGIN = 12

export function GitBlameHoverCard({
  target,
  onMouseEnter,
  onMouseLeave
}: {
  readonly target: GitBlameHoverTarget
  onMouseEnter(): void
  onMouseLeave(): void
}) {
  const { t, i18n } = useTranslation()
  const [copiedField, setCopiedField] = useState<'hash' | 'message' | null>(null)
  const { commit, anchorRect } = target
  if (commit.uncommitted) return null

  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const justNow = t('files.blameJustNow', 'just now')
  const relative = commit.uncommitted
    ? ''
    : formatRelativeBlameTime(commit.authorTime, locale, justNow)
  const absolute = commit.uncommitted ? '' : formatAbsoluteBlameTime(commit.authorTime, locale)

  const placeBelow = anchorRect.top < 170
  const maxLeft = Math.max(VIEWPORT_MARGIN, window.innerWidth - CARD_WIDTH - VIEWPORT_MARGIN)
  const left = Math.min(Math.max(VIEWPORT_MARGIN, anchorRect.left), maxLeft)
  const top = placeBelow ? anchorRect.bottom + 6 : anchorRect.top - 6

  const copyText = (value: string, field: 'hash' | 'message') => {
    void navigator.clipboard.writeText(value).then(() => {
      setCopiedField(field)
      window.setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 1400)
    })
  }

  return (
    <div
      role="tooltip"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={{
        left: `${left}px`,
        top: `${top}px`,
        width: `${CARD_WIDTH}px`,
        transform: placeBelow ? undefined : 'translateY(-100%)'
      }}
      className="fixed z-50 rounded-lg border border-border bg-popover px-2.5 py-2 text-xs text-popover-foreground shadow-lg"
    >
      <div className="flex items-center gap-2">
        <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-brand/15 text-[10.5px] font-semibold text-brand">
          {authorInitials(commit.author)}
        </span>
        <div className="flex min-w-0 flex-1 flex-col items-start text-left">
          <div className="flex w-full flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span className="truncate font-semibold text-foreground">{commit.author}</span>
            {!commit.uncommitted && (
              <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                <Clock className="size-3 shrink-0" />
                <span>{relative}</span>
                {absolute && <span className="opacity-80">({absolute})</span>}
              </span>
            )}
          </div>
          {commit.authorEmail && !commit.uncommitted && (
            <div className="w-full truncate text-[11px] leading-tight text-muted-foreground">
              {commit.authorEmail}
            </div>
          )}
        </div>
      </div>

      <p className="mt-1.5 break-words text-[12px] leading-relaxed text-foreground">
        {commit.uncommitted
          ? t('files.blameUncommittedHint', 'This line has local changes not yet committed to Git.')
          : commit.summary}
      </p>

      {!commit.uncommitted && commit.shortHash && (
        <div className="mt-1.5 flex items-center justify-between gap-2">
          {commit.summary && (
            <button
              type="button"
              title={t('files.blameCopyMessage', 'Copy commit message')}
              onClick={() => copyText(commit.summary, 'message')}
              className="-ml-1.5 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              {copiedField === 'message' ? (
                <>
                  <Check className="size-3 text-emerald-500" />
                  <span>{t('files.blameCopied', 'Copied')}</span>
                </>
              ) : (
                <>
                  <Copy className="size-3" />
                  <span>{t('files.blameCopyMessage', 'Copy commit message')}</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            title={t('files.blameCopyHash', 'Copy commit hash')}
            onClick={() => copyText(commit.hash, 'hash')}
            className="-mr-1.5 ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[11px] text-brand transition-colors hover:bg-accent"
          >
            <GitCommitHorizontal className="size-3.5" />
            <span>{commit.shortHash}</span>
            {copiedField === 'hash' ? (
              <Check className="size-3 text-emerald-500" />
            ) : (
              <Copy className="size-3 opacity-70" />
            )}
          </button>
        </div>
      )}
    </div>
  )
}
