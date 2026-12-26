import type { TccPermissionKind } from '@cowoo/shared'
import { Check } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useScreenSnapSettings } from '../screen-snap/use-screen-snap-settings'

export function WelcomeMacPermissions({ showScreenSnap }: { showScreenSnap?: boolean }) {
  const { t } = useTranslation()
  const [value] = useScreenSnapSettings(showScreenSnap ? 'live' : false)
  const permissions = value?.permissions
  const [diskAccess, setDiskAccess] = useState<boolean | null>(null)
  useEffect(() => {
    const check = window.cowooDesktop?.browser?.checkMacFullDiskAccess
    if (!check) return
    let revision = 0
    const refresh = async () => {
      const id = ++revision
      const granted = await check().catch(() => null)
      if (id === revision) setDiskAccess(granted)
    }
    void refresh()
    window.addEventListener('focus', refresh)
    return () => {
      ++revision
      window.removeEventListener('focus', refresh)
    }
  }, [])

  return (
    <>
      <PermissionRow
        kind="full-disk-access"
        granted={diskAccess}
        description={t('welcome.fullDiskAccessDescription')}
      />
      {showScreenSnap && permissions?.platformSupported && (
        <>
          <PermissionRow
            kind="accessibility"
            granted={permissions.accessibility}
            description={t('welcome.accessibilityDescription')}
          />
          <PermissionRow
            kind="screen-capture"
            granted={permissions.screenRecording && !permissions.screenRecordingRequiresRestart}
            restart={permissions.screenRecordingRequiresRestart}
            description={t('welcome.screenRecordingDescription')}
          />
        </>
      )}
    </>
  )
}

function PermissionRow({
  kind,
  granted,
  restart,
  description
}: {
  kind: TccPermissionKind
  granted: boolean | null
  restart?: boolean
  description: string
}) {
  const { t } = useTranslation()
  const label = t(`screenSnap.permission-${kind}`)
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5">
      <div className="min-w-0 flex-[1_1_16rem] space-y-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h3 className="text-sm font-semibold">{label}</h3>
          {granted !== null && (
            <span
              role="status"
              className={
                granted
                  ? 'inline-flex items-center gap-1 text-xs text-status-ready'
                  : 'text-xs text-muted-foreground'
              }
            >
              {granted && <Check aria-hidden className="size-3.5" />}
              {t(
                restart
                  ? 'screenSnap.restartRequired'
                  : granted
                    ? 'welcome.permissionGranted'
                    : 'welcome.permissionNeeded'
              )}
            </span>
          )}
        </div>
        <p className="text-xs leading-snug text-muted-foreground">{description}</p>
      </div>
      {!granted && (
        <Button
          size="sm"
          variant="secondary"
          className="bg-brand-soft text-brand-text hover:bg-brand-soft/75"
          aria-label={
            restart
              ? t('screenSnap.restart')
              : t('screenSnap.enablePermission', { permission: label })
          }
          onClick={() => void window.cowooDesktop?.tccGuide.open(kind)}
        >
          {t(restart ? 'screenSnap.restart' : 'screenSnap.enable')}
        </Button>
      )}
    </li>
  )
}
