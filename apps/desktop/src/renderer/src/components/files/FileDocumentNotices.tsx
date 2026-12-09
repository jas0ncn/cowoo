import { useTranslation } from 'react-i18next'

export function FileDocumentNotices({
  stale,
  changedOnDisk,
  error
}: {
  stale: boolean
  changedOnDisk: boolean
  error: string
}) {
  const { t } = useTranslation()
  return (
    <>
      {stale && (
        <p role="status" className="p-2 text-xs text-muted-foreground">
          {t(
            'files.workspaceChanged',
            'The workspace changed. Switch back before saving this draft.'
          )}
        </p>
      )}
      {changedOnDisk && (
        <p role="status" className="p-2 text-xs text-destructive">
          {t(
            'files.changedOnDisk',
            'This file changed on disk. Your unsaved edits are kept; review before saving.'
          )}
        </p>
      )}
      {error && (
        <p role="alert" className="select-text p-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </>
  )
}
