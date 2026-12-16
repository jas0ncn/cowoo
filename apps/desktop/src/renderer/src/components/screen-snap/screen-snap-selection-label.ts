import type { ScreenCaptureContext } from '@cowoo/shared'

export function screenSnapSelectionLabel({
  appName,
  elementLabel
}: Pick<ScreenCaptureContext, 'appName' | 'elementLabel'>) {
  return elementLabel ? `${appName} · ${elementLabel}` : appName
}
