import { CaseSensitive, ChevronDown, ChevronUp, Regex, WholeWord, X } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

export interface FileFindBarProps {
  query: string
  active: number
  total: number
  truncated: boolean
  caseSensitive: boolean
  wholeWord: boolean
  regex: boolean
  showWholeWord?: boolean
  showRegex?: boolean
  notice?: string
  onChangeQuery(next: string): void
  onToggleCase(): void
  onToggleWholeWord(): void
  onToggleRegex(): void
  onStep(forward: boolean): void
  onClose(): void
}

function Toggle({
  pressed,
  label,
  onClick,
  children
}: {
  pressed: boolean
  label: string
  onClick(): void
  children: ReactNode
}) {
  return (
    <Button
      type="button"
      variant={pressed ? 'secondary' : 'ghost'}
      size="icon-xs"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}

export function FileFindBar(props: FileFindBarProps) {
  const { t } = useTranslation()
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  const showWholeWord = props.showWholeWord ?? true
  const showRegex = props.showRegex ?? true
  const hasQuery = props.query.length > 0
  const counter = !hasQuery
    ? ''
    : props.total === 0
      ? t('files.findNoResults', 'No results')
      : `${props.active + 1}/${props.total}${props.truncated ? '+' : ''}`

  return (
    <div className="bg-muted/70">
      <div className="flex items-center gap-1 px-2 py-1.5">
        <input
          ref={inputRef}
          type="text"
          value={props.query}
          spellCheck={false}
          placeholder={t('files.findPlaceholder', 'Search in file')}
          aria-label={t('files.find', 'Search in file')}
          className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-ring"
          onChange={(event) => props.onChangeQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              props.onStep(!event.shiftKey)
            } else if (event.key === 'Escape') {
              event.preventDefault()
              props.onClose()
            }
          }}
        />
        <Toggle
          pressed={props.caseSensitive}
          label={t('files.findMatchCase', 'Match case')}
          onClick={props.onToggleCase}
        >
          <CaseSensitive className="size-3.5" />
        </Toggle>
        {showWholeWord && (
          <Toggle
            pressed={props.wholeWord}
            label={t('files.findWholeWord', 'Match whole word')}
            onClick={props.onToggleWholeWord}
          >
            <WholeWord className="size-3.5" />
          </Toggle>
        )}
        {showRegex && (
          <Toggle
            pressed={props.regex}
            label={t('files.findRegex', 'Use regular expression')}
            onClick={props.onToggleRegex}
          >
            <Regex className="size-3.5" />
          </Toggle>
        )}
        <span className="min-w-12 shrink-0 text-center text-[11px] tabular-nums text-muted-foreground">
          {counter}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={props.total === 0}
          aria-label={t('files.findPrevious', 'Previous match')}
          onClick={() => props.onStep(false)}
        >
          <ChevronUp className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={props.total === 0}
          aria-label={t('files.findNext', 'Next match')}
          onClick={() => props.onStep(true)}
        >
          <ChevronDown className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t('common.close', 'Close')}
          onClick={props.onClose}
        >
          <X className="size-3.5" />
        </Button>
      </div>
      {props.notice && (
        <p role="status" className="px-2.5 pb-1.5 text-[11px] text-muted-foreground">
          {props.notice}
        </p>
      )}
    </div>
  )
}
