import { FileDiff, Send, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { authorAccentClass, type DiffRoutingOption } from './diff-selection-routing'

export interface AskCardFileTag {
  readonly key: string
  readonly label: string
  readonly additions: number
  readonly deletions: number
}

export function GitDiffInlineAskCard({
  fileName,
  rangeLabel,
  additions,
  deletions,
  fileTags,
  options,
  selectedOptionKey,
  submitting,
  onSelectOption,
  onCancel,
  onSubmit
}: {
  readonly fileName: string
  readonly rangeLabel: string
  readonly additions: number
  readonly deletions: number
  readonly fileTags?: readonly AskCardFileTag[]
  readonly options: readonly DiffRoutingOption[]
  readonly selectedOptionKey: string
  readonly submitting: boolean
  onSelectOption(key: string): void
  onCancel(): void
  onSubmit(question: string): Promise<void>
}) {
  const { t } = useTranslation()
  const [question, setQuestion] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    textareaRef.current?.focus()
  }, [])

  const activeOption = options.find((o) => o.key === selectedOptionKey) ?? options[0]

  const submit = async () => {
    const trimmed = question.trim()
    if (!trimmed || submitting || !activeOption) return
    await onSubmit(trimmed)
  }

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      className="pointer-events-auto w-full max-w-[680px] overflow-hidden rounded-xl border border-brand/35 bg-popover/97 p-2.5 font-sans shadow-2xl ring-1 ring-brand/15 backdrop-blur-md"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex min-w-0 items-center gap-1.5">
          {options.length > 0 && (
            <div className="inline-flex max-w-[280px] items-center gap-1.5 rounded-lg border border-border/80 bg-secondary/70 px-2 py-0.5">
              <span
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  authorAccentClass(activeOption?.agentId ?? null)
                )}
              />
              <select
                aria-label={t('diff.routeTargetLabel', 'Target conversation and agent')}
                value={activeOption?.key ?? ''}
                onChange={(e) => onSelectOption(e.target.value)}
                disabled={submitting}
                className="min-w-0 truncate bg-transparent pr-1 text-[11.5px] font-medium text-foreground outline-none"
              >
                {options.map((opt) => {
                  const origin = opt.isDirectThread
                    ? t('diff.originDirect', 'Direct chat')
                    : opt.threadTitle
                  const matchSuffix =
                    opt.isAuthorMatch && opt.linesMatched > 0
                      ? ` · ${t('diff.authorLinesCount', { count: opt.linesMatched, defaultValue: '{{count}}L' })}`
                      : ''
                  return (
                    <option key={opt.key} value={opt.key}>
                      {`@${opt.agentName} · ${origin}${matchSuffix}`}
                    </option>
                  )
                })}
              </select>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-brand-soft px-2 py-0.5 font-mono text-[10.5px] text-brand-text">
            <FileDiff className="size-3 shrink-0 opacity-80" />
            <span className="max-w-[160px] truncate">{fileName}</span>
            {rangeLabel && <span className="opacity-85">{rangeLabel}</span>}
            {additions > 0 && (
              <span className="text-emerald-600 dark:text-emerald-400">+{additions}</span>
            )}
            {deletions > 0 && (
              <span className="text-rose-600 dark:text-rose-400">-{deletions}</span>
            )}
          </span>
          <button
            type="button"
            title={t('common.cancel', 'Cancel')}
            aria-label={t('common.cancel', 'Cancel')}
            onClick={onCancel}
            className="inline-flex size-6 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>

      {fileTags && fileTags.length > 1 && (
        <div className="mb-2 flex max-h-20 flex-wrap gap-1 overflow-y-auto">
          {fileTags.map((tag) => (
            <span
              key={tag.key}
              className="inline-flex items-center gap-1 rounded-md border border-brand/25 bg-brand-soft/70 px-1.5 py-0.5 font-mono text-[10px] text-brand-text"
            >
              <span className="max-w-[140px] truncate">{tag.label}</span>
              {tag.additions > 0 && (
                <span className="text-emerald-600 dark:text-emerald-400">+{tag.additions}</span>
              )}
              {tag.deletions > 0 && (
                <span className="text-rose-600 dark:text-rose-400">-{tag.deletions}</span>
              )}
            </span>
          ))}
        </div>
      )}

      <div className="flex items-end gap-2">
        <textarea
          ref={textareaRef}
          rows={1}
          value={question}
          disabled={submitting}
          placeholder={t(
            'diff.inlineAskPlaceholder',
            'Ask about these selected changes… (⌘↵ to send)'
          )}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Escape') {
              e.preventDefault()
              onCancel()
              return
            }
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault()
              void submit()
            }
          }}
          className="block field-sizing-content max-h-32 min-h-[36px] min-w-0 flex-1 resize-none overflow-y-auto rounded-lg border border-border/80 bg-background/80 px-2.5 py-2 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground outline-none focus:border-ring"
        />

        <Button
          size="sm"
          disabled={!question.trim() || submitting || !activeOption}
          onClick={() => void submit()}
          className="h-9 shrink-0 gap-1.5 rounded-lg px-3"
        >
          <Send className="size-3" />
          <span>{t('diff.askNow', 'Ask now')}</span>
          <kbd className="font-mono text-[9.5px] opacity-80">⌘↵</kbd>
        </Button>
      </div>

      {activeOption && !activeOption.isCurrentThread && (
        <div className="mt-1.5 truncate text-[10.5px] text-muted-foreground">
          {t('diff.willSwitchThread', {
            title: activeOption.isDirectThread
              ? `@${activeOption.agentName}`
              : activeOption.threadTitle,
            defaultValue: 'Will route to {{title}}'
          })}
        </div>
      )}
    </div>
  )
}
