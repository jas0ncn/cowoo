import { Check } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

const SAVED_NOTICE_MS = 1800

export function AgentProfileSaveBar({
  dirty,
  saving,
  canSave,
  error,
  onDiscard,
  onSave
}: {
  readonly dirty: boolean
  readonly saving: boolean
  readonly canSave: boolean
  readonly error: string
  readonly onDiscard: () => void
  readonly onSave: () => void
}) {
  const { t } = useTranslation()
  const [justSaved, setJustSaved] = useState(false)
  const wasSaving = useRef(false)

  useEffect(() => {
    if (wasSaving.current && !saving && !error) setJustSaved(true)
    wasSaving.current = saving
  }, [saving, error])

  useEffect(() => {
    if (!justSaved) return
    if (dirty) {
      setJustSaved(false)
      return
    }
    const timer = setTimeout(() => setJustSaved(false), SAVED_NOTICE_MS)
    return () => clearTimeout(timer)
  }, [justSaved, dirty])

  if (!dirty && !saving && !justSaved && !error) return null

  return (
    <footer
      aria-live="polite"
      className="flex shrink-0 items-center justify-between gap-3 border-t border-border bg-card px-4 py-2.5"
    >
      {error ? (
        <p
          role="alert"
          className="min-w-0 select-text truncate text-xs text-destructive"
          title={error}
        >
          {error}
        </p>
      ) : justSaved && !dirty ? (
        <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <Check className="size-3.5 text-status-ready" />
          {t('agent.changesSaved', 'Changes saved')}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          {t('agent.unsavedChanges', 'You have unsaved changes')}
        </p>
      )}
      {(dirty || saving) && (
        <div className="flex shrink-0 gap-2">
          <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={onDiscard}>
            {t('agent.discardChanges', 'Discard')}
          </Button>
          <Button type="button" size="sm" disabled={saving || !canSave} onClick={onSave}>
            {t('common.save')}
          </Button>
        </div>
      )}
    </footer>
  )
}
