import { cn } from '@/lib/class-names'
import { ConnectorBrandIcon } from './ConnectorBrandIcon'

export function ConnectorChannelButton({
  brand,
  label,
  subtitle,
  selected,
  onSelect
}: {
  readonly brand: 'feishu' | 'weixin' | 'telegram'
  readonly label: string
  readonly subtitle: string
  readonly selected: boolean
  onSelect(): void
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        'cursor-pointer rounded-xl border p-3 text-left transition',
        selected ? 'border-primary/50 bg-brand-soft/45' : 'border-border bg-card hover:bg-accent'
      )}
    >
      <span className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-foreground">
        <ConnectorBrandIcon brand={brand} />
        {label}
      </span>
      <p className="mt-1 truncate text-xs text-muted-foreground">{subtitle}</p>
    </button>
  )
}
