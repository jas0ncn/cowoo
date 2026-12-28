import { cn } from '@/lib/class-names'

export interface WorkspaceDrawerSegmentedTabOption<T extends string> {
  readonly id: T
  readonly label: string
  readonly dataAttr?: Readonly<Record<string, string>>
}

export function WorkspaceDrawerSegmentedTabs<T extends string>({
  value,
  ariaLabel,
  options,
  onChange
}: {
  readonly value: T
  readonly ariaLabel: string
  readonly options: readonly WorkspaceDrawerSegmentedTabOption<T>[]
  onChange(next: T): void
}) {
  return (
    <div className="px-2.5 pb-2">
      <div
        role="tablist"
        aria-label={ariaLabel}
        className={cn(
          'grid w-full rounded-md bg-muted/75 p-0.5 text-[11px]',
          options.length === 3 ? 'grid-cols-3' : 'grid-cols-2'
        )}
      >
        {options.map(({ id, label, dataAttr }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={value === id}
            {...dataAttr}
            onClick={() => onChange(id)}
            className={cn(
              'flex h-6 items-center justify-center rounded-[5px] px-2 font-medium whitespace-nowrap transition-colors',
              value === id
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}
