import { FileDiff, Send, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Textarea } from '@/components/ui/input'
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
    textareaRef.current?.focus({ preventScroll: true })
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
      className="pointer-events-auto relative w-full max-w-[560px] overflow-hidden rounded-xl border border-border bg-popover p-2 font-sans text-popover-foreground shadow-sm"
    >
      <Button
        variant="ghost"
        size="icon-sm"
        className="absolute top-2 right-2"
        aria-label={t('common.close')}
        title={t('common.close')}
        onClick={onCancel}
      >
        <X className="size-4" />
      </Button>
      <div className="mb-2 flex min-h-6 flex-wrap items-center gap-2 pr-8 text-[11px]">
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

      <div className="flex flex-col items-end gap-1">
        <Textarea
          ref={textareaRef}
          rows={2}
          style={{ fontSize: 13 }}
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
          className="field-sizing-content max-h-32 min-h-12 resize-none border-0 bg-transparent px-1.5 leading-relaxed focus-visible:ring-0"
        />

        <div className="flex w-full min-w-0 items-center gap-2">
          {options.length > 0 && (
            <div className="inline-flex min-w-0 max-w-[280px] items-center gap-1.5 rounded-lg border border-border/80 bg-secondary/70 px-2 py-0.5">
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
          <Button
            size="xs"
            disabled={!question.trim() || submitting || !activeOption}
            onClick={() => void submit()}
            className="ml-auto gap-1"
          >
            <Send className="size-3" />
            <span>{t('diff.askNow', 'Ask now')}</span>
          </Button>
        </div>
      </div>
    </div>
  )
}
