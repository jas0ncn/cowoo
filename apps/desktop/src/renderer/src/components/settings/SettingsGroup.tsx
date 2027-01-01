import type { ReactNode } from 'react'

interface SettingsSectionProps {
  readonly title: string
  readonly headerAction?: ReactNode
  readonly children: ReactNode
}

export function SettingsSection({ title, headerAction, children }: SettingsSectionProps) {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4 border-b border-border/70 pb-4">
        <h2 className="flex min-h-7 flex-1 items-center [app-region:drag] text-xl font-semibold tracking-tight text-foreground">
          {title}
        </h2>
        {headerAction}
      </div>
      <div className="space-y-6">{children}</div>
    </div>
  )
}

export function SettingsGroup({
  title,
  status,
  children
}: {
  title: string
  status?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="space-y-2.5">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <h3 className="text-[15px] font-semibold leading-tight text-foreground">{title}</h3>
        {status}
      </div>
      <div className="divide-y divide-border/75 overflow-hidden rounded-xl border border-border bg-card px-4">
        {children}
      </div>
    </section>
  )
}

export function SettingsRow({
  label,
  description,
  control
}: {
  label: ReactNode
  description?: ReactNode
  control: ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-5 py-2.5">
      <div className="min-w-0 space-y-1">
        <div className="text-[13.5px] font-medium text-foreground">{label}</div>
        {description && (
          <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>
        )}
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  )
}
