import { Search, X } from 'lucide-react'
import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ArtifactIconButton } from './ArtifactIconButton'

export function ArtifactSearchInput({
  inputRef,
  label,
  value,
  onChange,
  onStep
}: {
  inputRef: RefObject<HTMLInputElement | null>
  label: string
  value: string
  onChange(value: string): void
  onStep?(step: number): void
}) {
  const { t } = useTranslation()
  return (
    <div className="flex h-6 min-w-14 max-w-64 flex-1 items-center gap-1 rounded-md border border-input bg-background px-1.5 focus-within:ring-1 focus-within:ring-ring">
      <Search aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      <input
        ref={inputRef}
        aria-label={label}
        placeholder={label}
        className="w-full min-w-0 select-text bg-transparent text-xs outline-none"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            event.currentTarget.blur()
          }
          if (!onStep || !['Enter', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
          event.preventDefault()
          onStep(event.key === 'ArrowUp' || event.shiftKey ? -1 : 1)
        }}
      />
      {value && (
        <ArtifactIconButton
          label={t('artifactPreview.clearSearch', 'Clear search')}
          className="size-4 shrink-0"
          onClick={() => {
            onChange('')
            inputRef.current?.focus()
          }}
        >
          <X />
        </ArtifactIconButton>
      )}
    </div>
  )
}
