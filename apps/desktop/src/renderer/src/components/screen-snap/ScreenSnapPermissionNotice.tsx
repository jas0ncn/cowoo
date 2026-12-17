import type { ScreenSnapPermissions } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

export function ScreenSnapPermissionNotice({
  permissions
}: {
  permissions: ScreenSnapPermissions
}) {
  const { t } = useTranslation()
  if (!permissions.platformSupported) return null
  const capture = permissions.screenRecording && !permissions.screenRecordingRequiresRestart
  if (capture && permissions.accessibility) return null
  const kind = capture ? 'accessibility' : 'screen-capture'
  const message = permissions.screenRecordingRequiresRestart
    ? 'restartHint'
    : capture
      ? 'windowOnly'
      : permissions.accessibility
        ? 'textExtractOnly'
        : 'textOnly'
  const description = t(`screenSnap.${message}`)
  const permission = t(`screenSnap.permission-${kind}`)
  return (
    <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-1 text-xs text-muted-foreground">
      <span className="min-w-0 truncate text-[11px] tracking-tight" title={description}>
        {description}
      </span>
      <Button
        size="xs"
        variant="ghost"
        className="shrink-0 text-brand-text"
        aria-label={t(
          permissions.screenRecordingRequiresRestart
            ? 'screenSnap.restart'
            : 'screenSnap.enablePermission',
          { permission }
        )}
        onClick={() => void window.cowooDesktop?.tccGuide.open(kind, true)}
      >
        {t(permissions.screenRecordingRequiresRestart ? 'screenSnap.restart' : 'screenSnap.enable')}
      </Button>
    </div>
  )
}
