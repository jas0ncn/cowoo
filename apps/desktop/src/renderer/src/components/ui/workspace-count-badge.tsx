const badgeClasses = {
  toolbar:
    'pointer-events-none absolute -top-[3px] -right-[3px] flex h-3 min-w-3 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--brand)_14%,var(--sidebar))] px-[3px] text-[8.5px] leading-none font-semibold tabular-nums text-brand-text ring-[1.5px] ring-sidebar group-data-[active=true]:bg-primary group-data-[active=true]:text-primary-foreground',
  inline: 'text-[11px] leading-none font-semibold tabular-nums text-brand-text',
  home: 'rounded-full bg-brand-soft px-1.5 py-0.5 text-[10px] leading-none font-semibold tabular-nums text-brand-text'
} as const

export function WorkspaceCountBadge({
  count = 0,
  variant = 'toolbar'
}: {
  readonly count?: number
  readonly variant?: keyof typeof badgeClasses
}) {
  if (count <= 0) return null
  return <span className={badgeClasses[variant]}>{count > 99 ? '99+' : count}</span>
}
