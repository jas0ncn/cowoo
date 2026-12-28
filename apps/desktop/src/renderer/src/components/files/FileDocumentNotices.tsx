import { Code, Eye, Save } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

export function FileDocumentToolbarButtons({
  hasDescriptor,
  preview,
  previewAction,
  dirty,
  saving,
  stale,
  archived,
  onTogglePreview,
  onSave
}: {
  hasDescriptor: boolean
  preview: boolean
  previewAction: string
  dirty: boolean
  saving: boolean
  stale: boolean
  archived: boolean
  onTogglePreview(): void
  onSave(): void
}) {
  const { t } = useTranslation()
  return (
    <>
      {hasDescriptor && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="shrink-0"
          title={previewAction}
          aria-label={previewAction}
          onClick={onTogglePreview}
        >
          {preview ? <Code /> : <Eye />}
        </Button>
      )}
      {(!preview || dirty) && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="shrink-0"
          title={t('common.save')}
          aria-label={t('common.save')}
          disabled={!dirty || saving || stale || archived}
          onClick={onSave}
        >
          <Save />
        </Button>
      )}
    </>
  )
}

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
