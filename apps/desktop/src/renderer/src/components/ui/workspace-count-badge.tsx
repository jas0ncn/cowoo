const badgeClasses = {
  toolbar:
    'rounded-full bg-primary px-1.5 text-[10px] leading-4 font-semibold tabular-nums text-primary-foreground',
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
