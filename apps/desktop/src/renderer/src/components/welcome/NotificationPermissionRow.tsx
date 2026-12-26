import type { NotificationPermissionStatus } from '@cowoo/shared'
import { Check, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/class-names'
import { useNotificationSettingsStore } from '@/state/notification-settings-store'

export function NotificationPermissionRow() {
  const { t } = useTranslation()
  const enabled = useNotificationSettingsStore((s) => s.settings.enabled)
  const setEnabled = useNotificationSettingsStore((s) => s.setEnabled)
  const [status, setStatus] = useState<NotificationPermissionStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const inProgress = useRef(false)

  const readStatus = useCallback(async (request = false) => {
    if (inProgress.current) return
    inProgress.current = true
    setBusy(true)
    try {
      const desktop = window.cowooDesktop
      const result = request
        ? await desktop?.requestNotificationPermission()
        : await desktop?.getNotificationPermission()
      setStatus(result ?? 'unsupported')
    } catch {
      setStatus('unsupported')
    } finally {
      inProgress.current = false
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    void readStatus()
    const onFocus = () => void readStatus()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [readStatus])

  function handleToggle(next: boolean) {
    setEnabled(next)
    if (next && status !== 'granted') void readStatus(true)
  }

  const label = t('welcome.notificationsTitle', 'Desktop Notifications')

  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5">
      <div className="min-w-0 flex-[1_1_16rem] space-y-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h3 className="text-sm font-semibold text-foreground">{label}</h3>
          {status && <StatusBadge status={status} />}
        </div>
        <p className="text-xs leading-snug text-muted-foreground">
          {t(
            'welcome.notificationsDescription',
            'Get native alerts when an agent finishes, needs approval, asks a question, or an automation completes.'
          )}
        </p>
      </div>
      <div className="flex max-w-full flex-wrap items-center gap-2">
        <Switch
          aria-label={label}
          checked={enabled && status === 'granted'}
          disabled={busy || !status || status === 'unsupported'}
          onCheckedChange={(next) => void handleToggle(next)}
        />
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={t('welcome.recheckPermission')}
          title={t('welcome.recheckPermission')}
          disabled={busy}
          onClick={() => void readStatus()}
        >
          <RefreshCw
            aria-hidden="true"
            className={cn('size-3.5', busy && 'motion-safe:animate-spin')}
          />
        </Button>
      </div>
    </li>
  )
}

function StatusBadge({ status }: { status: NotificationPermissionStatus }) {
  const { t } = useTranslation()
  const text =
    status === 'granted'
      ? t('welcome.permissionGranted', 'Granted')
      : status === 'denied'
        ? t('welcome.notificationBlocked', 'Blocked')
        : status === 'undetermined'
          ? t('welcome.notificationNotRequested', 'Not requested')
          : t('welcome.permissionUnsupported', 'Unsupported')

  return (
    <span
      role="status"
      className={cn(
        'inline-flex items-center gap-1 text-xs',
        status === 'granted' ? 'text-status-ready' : 'text-muted-foreground'
      )}
    >
      {status === 'granted' && <Check aria-hidden="true" className="size-3.5" />}
      {text}
    </span>
  )
}
