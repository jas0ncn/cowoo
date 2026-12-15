import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

interface BrowserFindBarProps {
  readonly query: string
  readonly activeMatch: number
  readonly totalMatches: number
  onChangeQuery(next: string): void
  onFindNext(forward: boolean): void
  onClose(): void
}

export function BrowserFindBar({
  query,
  activeMatch,
  totalMatches,
  onChangeQuery,
  onFindNext,
  onClose
}: BrowserFindBarProps) {
  const { t } = useTranslation()
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  return (
    <div className="flex items-center gap-1.5 bg-muted/70 px-3 py-1.5">
      <input
        ref={inputRef}
        type="text"
        value={query}
        placeholder={t('browser.findPlaceholder', 'Find in page...')}
        aria-label={t('browser.findInPage', 'Find in page')}
        className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-ring"
        onChange={(event) => onChangeQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            onFindNext(!event.shiftKey)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            onClose()
          }
        }}
      />
      <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
        {query.trim() ? `${activeMatch}/${totalMatches}` : ''}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        disabled={!query.trim()}
        aria-label={t('browser.findPrevious', 'Previous match')}
        onClick={() => onFindNext(false)}
      >
        <ChevronUp className="size-3.5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        disabled={!query.trim()}
        aria-label={t('browser.findNext', 'Next match')}
        onClick={() => onFindNext(true)}
      >
        <ChevronDown className="size-3.5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t('common.close', 'Close')}
        onClick={onClose}
      >
        <X className="size-3.5" />
      </Button>
    </div>
  )
}
