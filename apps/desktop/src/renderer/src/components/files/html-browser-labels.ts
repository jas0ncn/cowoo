import type { LocalHtmlBrowserOpenErrorCode } from '@cowoo/shared'
import type { TFunction } from 'i18next'

export function isDesktopHtmlBrowserAvailable(): boolean {
  return (
    typeof window !== 'undefined' && typeof window.cowooDesktop?.openHtmlInBrowser === 'function'
  )
}

export function htmlBrowserErrorMessage(t: TFunction, code: LocalHtmlBrowserOpenErrorCode): string {
  if (code === 'not_found') {
    return t('fileManager.errorNotFound', 'Path does not exist or has been moved')
  }
  if (code === 'permission_denied') {
    return t(
      'fileManager.errorPermissionDenied',
      'No permission to access this path. Check system permissions.'
    )
  }
  if (code === 'not_html_file') {
    return t('htmlPreview.errorNotHtml', 'Only local HTML files can be opened in the browser')
  }
  return t('htmlPreview.errorOpenFailed', 'Unable to open this file in browser')
}
