import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import { ArtifactCopyButton } from './ArtifactCopyButton'

export function ArtifactCsvCell({
  row,
  column,
  value,
  active,
  inRange,
  prevValue,
  copied,
  editable,
  editingDraft,
  onSelect,
  onDragStart,
  onDragEnter,
  onStartEdit,
  onDraftChange,
  onCommitEdit,
  onCancelEdit,
  onCopy
}: {
  row: number
  column: number
  value: string
  active: boolean
  inRange: boolean
  prevValue?: string
  copied: boolean
  editable: boolean
  editingDraft: string | null
  onSelect(extend: boolean): void
  onDragStart?(extend: boolean): void
  onDragEnter?(): void
  onStartEdit(): void
  onDraftChange(next: string): void
  onCommitEdit(advanceCol: boolean): void
  onCancelEdit(): void
  onCopy(): void
}) {
  const { t } = useTranslation()
  return (
    <td
      title={prevValue !== undefined ? `${prevValue} → ${value}` : undefined}
      className={cn(
        'group relative h-8 border-r border-border/50 px-2',
        inRange && 'bg-brand-soft/60',
        active && 'ring-1 ring-inset ring-brand-text',
        prevValue !== undefined && 'bg-status-attention/20'
      )}
    >
      {editingDraft !== null ? (
        <input
          autoFocus
          data-csv-cell-input
          value={editingDraft}
          className="h-full w-full bg-background px-1 font-mono text-xs text-foreground outline-none ring-1 ring-brand-text"
          onChange={(e) => onDraftChange(e.target.value)}
          onBlur={() => onCommitEdit(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              onCommitEdit(false)
            } else if (e.key === 'Tab') {
              e.preventDefault()
              onCommitEdit(true)
            } else if (e.key === 'Escape') {
              e.preventDefault()
              onCancelEdit()
            }
          }}
        />
      ) : (
        <>
          <button
            type="button"
            data-csv-cell={`${row}:${column}`}
            className="block h-full w-full select-none truncate text-left outline-none focus-visible:ring-1 focus-visible:ring-ring"
            onPointerDown={(event) => {
              if (event.button !== 0) return
              onDragStart?.(event.shiftKey)
            }}
            onPointerEnter={() => onDragEnter?.()}
            onClick={(event) => {
              if (!onDragStart) onSelect(event.shiftKey)
            }}
            onDoubleClick={() => {
              if (editable) onStartEdit()
            }}
            aria-label={value || t('artifactPreview.emptyCell', 'Empty cell')}
            aria-pressed={active || inRange}
          >
            {prevValue !== undefined ? (
              <span className="inline-flex max-w-full items-center gap-1 truncate">
                <span className="max-w-[45%] truncate text-[10.5px] text-muted-foreground line-through">
                  {prevValue || '—'}
                </span>
                <span aria-hidden="true" className="shrink-0 text-[10px] text-muted-foreground">
                  →
                </span>
                <span className="truncate font-medium text-foreground">{value || '—'}</span>
              </span>
            ) : (
              value || <span className="text-muted-foreground/50">—</span>
            )}
          </button>
          <span
            className={cn(
              'absolute top-1/2 right-0.5 -translate-y-1/2 rounded bg-background opacity-0 group-focus-within:opacity-100 group-hover:opacity-100',
              (active || copied) && 'opacity-100'
            )}
          >
            <ArtifactCopyButton
              label={t('artifactPreview.copyValue', 'Copy value')}
              copied={copied}
              onCopy={onCopy}
            />
          </span>
        </>
      )}
    </td>
  )
}
