import { Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useScreenSnapSettings } from '../screen-snap/use-screen-snap-settings'

export function WelcomeScreenSnapPermissions() {
  const { t } = useTranslation()
  const [value] = useScreenSnapSettings('live')
  const permissions = value?.permissions
  if (!permissions?.platformSupported) return null

  return (
    <>
      {(['accessibility', 'screen-capture'] as const).map((kind) => {
        const capture = kind === 'screen-capture'
        const restart = capture && permissions.screenRecordingRequiresRestart
        const granted = capture
          ? permissions.screenRecording && !restart
          : permissions.accessibility
        const label = t(`screenSnap.permission-${kind}`)
        return (
          <li
            key={kind}
            className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 p-4"
          >
            <div className="min-w-0 flex-[1_1_16rem] space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <h3 className="text-sm font-semibold">{label}</h3>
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
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t(
                  capture
                    ? 'welcome.screenRecordingDescription'
                    : 'welcome.accessibilityDescription'
                )}
              </p>
            </div>
            {!granted && (
              <Button
                size="sm"
                variant="outline"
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
      })}
    </>
  )
}
