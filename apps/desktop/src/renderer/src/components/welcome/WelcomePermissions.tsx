import { Check, ExternalLink, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  UsageStatisticsRow,
  type useUsageStatistics
} from '@/components/settings/UsageStatisticsRow'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/class-names'
import { WelcomeScreenSnapPermissions } from './WelcomeScreenSnapPermissions'
import { NotificationPermissionRow } from './NotificationPermissionRow'

interface RecommendedPermission {
  title: string
  description: string
  settingsPath: string
  check?: () => Promise<boolean>
  openSettings?: () => Promise<void>
}

export function WelcomePermissions({
  isMac,
  showScreenSnap,
  usage
}: {
  isMac: boolean
  showScreenSnap?: boolean
  usage: ReturnType<typeof useUsageStatistics>
}) {
  const { t } = useTranslation()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  const browser = window.cowooDesktop?.browser
  const fullDiskAccess: RecommendedPermission = {
    title: t('welcome.fullDiskAccessTitle', 'Full Disk Access'),
    description: t(
      'welcome.fullDiskAccessDescription',
      'Allows Cowoo to import local Chrome cookies and access protected workspace folders.'
    ),
    settingsPath: t('welcome.fullDiskAccessHint', 'Privacy & Security → Full Disk Access → Cowoo'),
    check: browser?.checkMacFullDiskAccess,
    openSettings: browser?.openMacPrivacySettings
  }

  return (
    <div className="min-h-0 overflow-y-auto px-7 pt-2 pb-5">
      <DialogTitle ref={heading} tabIndex={-1} className="text-xl tracking-tight outline-none">
        {t('welcome.permissionsTitle', 'Recommended permissions')}
      </DialogTitle>
      <DialogDescription className="mt-2 text-sm leading-relaxed">
        {t(
          'welcome.permissionsBody',
          'These options are optional. You can continue now and change them later in settings.'
        )}
      </DialogDescription>
      <ul className="mt-5 divide-y divide-border rounded-xl border border-border bg-card">
        <NotificationPermissionRow />
        {isMac && <PermissionRow permission={fullDiskAccess} />}
        {isMac && showScreenSnap && <WelcomeScreenSnapPermissions />}
        {usage.settings?.available && (
          <li className="px-4 py-1.5">
            <UsageStatisticsRow {...usage} />
          </li>
        )}
      </ul>
    </div>
  )
}

function PermissionRow({ permission }: { permission: RecommendedPermission }) {
  const { t } = useTranslation()
  const { title, description, settingsPath, check, openSettings } = permission
  const [granted, setGranted] = useState<boolean | null>(null)
  const [checking, setChecking] = useState(false)
  const checkInProgress = useRef(false)

  const checkAccess = useCallback(async () => {
    if (!check || checkInProgress.current) return
    checkInProgress.current = true
    setChecking(true)
    try {
      setGranted(await check())
    } catch {
      setGranted(null)
    } finally {
      checkInProgress.current = false
      setChecking(false)
    }
  }, [check])

  useEffect(() => {
    void checkAccess()
    const onFocus = () => void checkAccess()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [checkAccess])

  return (
    <li className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3 p-4">
      <div className="min-w-0 flex-[1_1_16rem] space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          {granted !== null && (
            <span
              role="status"
              className={cn(
                'inline-flex items-center gap-1 text-xs',
                granted ? 'text-status-ready' : 'text-muted-foreground'
              )}
            >
              {granted && <Check aria-hidden="true" className="size-3.5" />}
              {granted
                ? t('welcome.permissionGranted', 'Granted')
                : t('welcome.permissionNeeded', 'Not granted')}
            </span>
          )}
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>
        <p className="text-xs text-muted-foreground">{settingsPath}</p>
      </div>
      <div className="flex max-w-full flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={granted === false ? 'default' : 'outline'}
          disabled={!openSettings}
          onClick={() => void openSettings?.()}
        >
          <ExternalLink aria-hidden="true" className="size-3.5" />
          {t('browserSettings.openPrivacySettings', 'Open System Settings')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={!check || checking}
          onClick={() => void checkAccess()}
        >
          <RefreshCw
            aria-hidden="true"
            className={cn('size-3.5', checking && 'motion-safe:animate-spin')}
          />
          {t('welcome.recheckPermission', 'Check again')}
        </Button>
      </div>
    </li>
  )
}
