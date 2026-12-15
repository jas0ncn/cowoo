import { formatBrowserDisplayHost, normalizeBrowserUrl } from '@cowoo/shared'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Lock,
  RotateCw,
  SquareDashedMousePointer,
  X
} from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'

interface BrowserToolbarProps {
  readonly url: string
  readonly isLoading: boolean
  readonly canGoBack: boolean
  readonly canGoForward: boolean
  readonly pickingElement: boolean
  readonly overflowMenu: ReactNode
  onNavigate(url: string): void
  onBack(): void
  onForward(): void
  onReload(): void
  onStop(): void
  onTogglePickElement(): void
}

export function BrowserToolbar({
  url,
  isLoading,
  canGoBack,
  canGoForward,
  pickingElement,
  overflowMenu,
  onNavigate,
  onBack,
  onForward,
  onReload,
  onStop,
  onTogglePickElement
}: BrowserToolbarProps) {
  const { t } = useTranslation()
  const [focused, setFocused] = useState(false)
  const [draft, setDraft] = useState(url)
  const inputRef = useRef<HTMLInputElement>(null)
  const { host, isSecure } = formatBrowserDisplayHost(url)

  useEffect(() => {
    if (!focused) setDraft(url)
  }, [focused, url])

  function enterEditMode() {
    setDraft(url)
    setFocused(true)
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
  }

  function commitNavigation() {
    const normalized = normalizeBrowserUrl(draft)
    if (normalized) {
      onNavigate(normalized)
      setDraft(normalized)
    } else {
      setDraft(url)
    }
    setFocused(false)
    inputRef.current?.blur()
  }

  return (
    <div className="flex items-center gap-1.5 bg-background px-2.5 py-1.5">
      <div className="flex shrink-0 items-center rounded-full border border-border bg-muted/35 p-0.5">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={!canGoBack}
          aria-label={t('browser.back', 'Back')}
          title={t('browser.back', 'Back')}
          className="rounded-full"
          onClick={onBack}
        >
          <ArrowLeft className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={!canGoForward}
          aria-label={t('browser.forward', 'Forward')}
          title={t('browser.forward', 'Forward')}
          className="rounded-full"
          onClick={onForward}
        >
          <ArrowRight className="size-3.5" />
        </Button>
        <div aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-border" />
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={isLoading ? t('browser.stop', 'Stop') : t('browser.reload', 'Reload')}
          title={isLoading ? t('browser.stop', 'Stop') : t('browser.reload', 'Reload')}
          className="rounded-full"
          onClick={isLoading ? onStop : onReload}
        >
          {isLoading ? <X className="size-3.5" /> : <RotateCw className="size-3.5" />}
        </Button>
      </div>

      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-pressed={pickingElement}
        aria-label={t('browser.pickElement', 'Select element')}
        title={t('browser.pickElement', 'Select element')}
        onClick={onTogglePickElement}
        className={cn(
          'size-7 shrink-0 rounded-full border',
          pickingElement
            ? 'border-brand-text/40 bg-brand-soft text-brand-text'
            : 'border-border bg-muted/35'
        )}
      >
        <SquareDashedMousePointer className="size-3.5" />
      </Button>

      <div
        className={cn(
          'relative flex h-7 min-w-0 flex-1 items-center rounded-full border bg-muted/35 px-3 transition',
          focused
            ? 'border-ring bg-background ring-1 ring-ring/30'
            : 'border-border hover:bg-muted/60'
        )}
      >
        {focused ? (
          <input
            ref={inputRef}
            type="text"
            value={draft}
            aria-label={t('browser.addressInput', 'Browser address')}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="w-full min-w-0 bg-transparent text-xs text-foreground outline-none"
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => {
              setDraft(url)
              setFocused(false)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                commitNavigation()
              } else if (event.key === 'Escape') {
                event.preventDefault()
                setDraft(url)
                setFocused(false)
                inputRef.current?.blur()
              }
            }}
          />
        ) : (
          <button
            type="button"
            title={url}
            aria-label={t('browser.addressInput', 'Browser address')}
            onClick={enterEditMode}
            onFocus={enterEditMode}
            className="flex h-full w-full min-w-0 items-center justify-center gap-1.5 text-xs text-foreground outline-none"
          >
            {isSecure ? (
              <Lock className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <AlertTriangle className="size-3 shrink-0 text-muted-foreground" />
            )}
            <span className="truncate font-medium">{host}</span>
          </button>
        )}
      </div>

      {overflowMenu}
    </div>
  )
}
