import { ArrowRight, MousePointerClick, GripVertical, ToggleRight } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { UsageStatisticsRow, useUsageStatistics } from '@/components/settings/UsageStatisticsRow'
import { DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { isScreenSnapGuideSupported } from './screen-snap-guide-support'
import { WelcomeMacPermissions } from './WelcomeMacPermissions'
import { NotificationPermissionRow } from './NotificationPermissionRow'

export function WelcomePermissions() {
  const { t } = useTranslation()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])

  return (
    <div className="px-7 pb-1">
      <DialogTitle ref={heading} tabIndex={-1} className="text-xl tracking-tight outline-none">
        {t('welcome.permissionsTitle')}
      </DialogTitle>
      <DialogDescription className="mt-1 text-sm leading-snug">
        {t('welcome.permissionsBody')}
      </DialogDescription>
      <PermissionList />
    </div>
  )
}

export function PermissionList({ inSettings = false }: { inSettings?: boolean }) {
  const { t } = useTranslation()
  const usage = useUsageStatistics()
  const showScreenSnap = isScreenSnapGuideSupported()
  const isMac = window.cowooDesktop?.platform === 'darwin' || showScreenSnap
  return (
    <>
      {isMac && (
        <ol className="mt-3 grid grid-cols-[1fr_1.55fr_1.25fr] items-center rounded-xl bg-brand-soft px-4 py-3 [@media(max-height:660px)]:mt-2 [@media(max-height:660px)]:py-2 text-[13px] font-medium text-brand-text">
          {[
            { icon: MousePointerClick, label: t('welcome.permissionOpen') },
            { icon: GripVertical, label: t('welcome.permissionDrag') },
            { icon: ToggleRight, label: t('welcome.permissionToggle') }
          ].map(({ icon: Icon, label }, index) => (
            <li key={label} className="flex items-center justify-center gap-2">
              {index > 0 && (
                <ArrowRight aria-hidden className="mr-auto size-4 shrink-0 opacity-50" />
              )}
              <Icon aria-hidden className="size-5 shrink-0" />
              <span className="mr-auto">{label}</span>
            </li>
          ))}
        </ol>
      )}
      <ul className="mt-3 divide-y divide-border rounded-xl border border-border bg-card [@media(max-height:660px)]:mt-2 [@media(max-height:660px)]:[&>li:not(:last-child)]:py-1.5">
        <NotificationPermissionRow />
        {isMac && <WelcomeMacPermissions showScreenSnap={showScreenSnap} />}
        {(inSettings || usage.settings?.available || usage.error) && (
          <li className="px-4">
            <UsageStatisticsRow {...usage} />
          </li>
        )}
      </ul>
    </>
  )
}
