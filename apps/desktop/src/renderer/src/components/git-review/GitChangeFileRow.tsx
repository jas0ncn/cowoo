import type { GitStatusFile } from '@cowoo/shared'
import { ArrowUpRight, CornerDownLeft, MessageSquare } from 'lucide-react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import { formatChangeFileTooltip, type ChangeOriginBadge } from './git-change-origin'
import { fileTypeBadge, gitStatusLetter, gitStatusTextClass } from './git-change-tree'

export interface GitFileSelectModifiers {
  readonly pin: boolean
  readonly toggle: boolean
  readonly range: boolean
}

export interface GitChangeRowHandlers {
  readonly repoId: string
  readonly activeKey: string | null
  readonly selectedFileKeys?: ReadonlySet<string>
  readonly hasMultiSelection?: boolean
  readonly originByFileKey?: ReadonlyMap<string, ChangeOriginBadge>
  onSelectFile(file: GitStatusFile, modifiers: GitFileSelectModifiers): void
  onSelectFolder?(files: GitStatusFile[], mode: 'toggle' | 'range'): void
  onOpenSourceFile(file: GitStatusFile): void
  onQuoteFile(file: GitStatusFile): void
  onAskFile(file: GitStatusFile): void
  onQuoteFolder?(label: string, files: GitStatusFile[]): void
  onAskFolder?(label: string, files: GitStatusFile[]): void
}

interface FileRowProps extends GitChangeRowHandlers {
  readonly file: GitStatusFile
  readonly name: string
  readonly depth: number
  readonly showParent: boolean
}

export const GitChangeFileRow = memo(function GitChangeFileRow({
  repoId,
  file,
  name,
  depth,
  showParent,
  activeKey,
  selectedFileKeys,
  originByFileKey,
  onSelectFile,
  onOpenSourceFile,
  onQuoteFile,
  onAskFile
}: FileRowProps) {
  const { t } = useTranslation()
  const key = `${file.section}:${file.path}`
  const scopedKey = `${repoId}:${key}`
  const isActive = activeKey === key
  const isMultiSelected = selectedFileKeys?.has(key) === true
  const highlighted = isMultiSelected || (isActive && (selectedFileKeys?.size ?? 0) === 0)
  const origin = originByFileKey?.get(key) ?? null
  const badge = fileTypeBadge(file.path)
  const parentDir =
    showParent && file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : ''

  return (
    <li>
      <div
        role="button"
        tabIndex={0}
        data-change-row-kind="file"
        data-change-row-key={scopedKey}
        aria-current={isActive || undefined}
        aria-selected={isMultiSelected || undefined}
        title={formatChangeFileTooltip(file.path, origin, t)}
        style={{ paddingLeft: `${depth * 11 + 14}px` }}
        onMouseDown={(e) => {
          if (e.shiftKey) e.preventDefault()
        }}
        onClick={(e) => {
          const toggle = e.metaKey || e.ctrlKey
          const range = e.shiftKey
          onSelectFile(file, { pin: !toggle && !range && e.detail >= 2, toggle, range })
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onSelectFile(file, { pin: false, toggle: false, range: false })
          }
        }}
        className={cn(
          'group flex h-[22px] w-full items-center justify-between gap-1 rounded-sm pr-1 text-[12px] outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring',
          highlighted
            ? 'bg-brand-soft font-medium text-foreground'
            : 'text-foreground hover:bg-accent'
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <span
            className={cn(
              'w-3.5 shrink-0 text-center font-mono text-[9px] font-bold',
              badge.className
            )}
          >
            {badge.label}
          </span>
          <span className="truncate">{name}</span>
          {parentDir && (
            <span className="truncate text-[10.5px] text-muted-foreground">{parentDir}</span>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-0.5">
          {origin && (
            <span
              className={cn(
                'inline-flex h-4 items-center truncate rounded px-1 text-[10px] leading-none font-medium group-hover:hidden group-focus-within:hidden',
                origin.isCurrentDirect
                  ? 'max-w-[96px] bg-brand-soft text-brand-text'
                  : 'max-w-[72px] bg-muted text-muted-foreground'
              )}
            >
              {origin.label}
            </span>
          )}
          <span className="hidden items-center gap-0.5 group-hover:inline-flex group-focus-within:inline-flex">
            <button
              type="button"
              title={t('diff.quoteFile', 'Add file to composer')}
              aria-label={t('diff.quoteFile', 'Add file to composer')}
              onClick={(e) => {
                e.stopPropagation()
                onQuoteFile(file)
              }}
              className="inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground"
            >
              <CornerDownLeft className="size-3" />
            </button>
            <button
              type="button"
              title={t('diff.askFile', 'Ask about file')}
              aria-label={t('diff.askFile', 'Ask about file')}
              onClick={(e) => {
                e.stopPropagation()
                onAskFile(file)
              }}
              className="inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground"
            >
              <MessageSquare className="size-3" />
            </button>
            {file.status !== 'deleted' && (
              <button
                type="button"
                title={t('diff.openSource', 'Open source file')}
                aria-label={t('diff.openSource', 'Open source file')}
                onClick={(e) => {
                  e.stopPropagation()
                  onOpenSourceFile(file)
                }}
                className="inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground"
              >
                <ArrowUpRight className="size-3" />
              </button>
            )}
          </span>
          <span
            className={cn(
              'w-3.5 text-center font-mono text-[10.5px] font-semibold',
              gitStatusTextClass(file.status)
            )}
          >
            {gitStatusLetter(file.status)}
          </span>
        </span>
      </div>
    </li>
  )
})
