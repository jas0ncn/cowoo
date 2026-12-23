import { ChevronDown, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { resolveLocalizedReleaseNotes, SupportedUiLocaleSchema } from '@cowoo/shared'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { cn } from '@/lib/class-names'
import { useReleaseNotesStore } from '@/state/release-notes-store'
import { ReleaseNotesMarkdown } from './ReleaseNotesMarkdown'

export function ReleaseNotesDialog() {
  const { t, i18n } = useTranslation()
  const dialog = useReleaseNotesStore((s) => s.dialog)
  const close = useReleaseNotesStore((s) => s.closeDialog)
  const markStartupShown = useReleaseNotesStore((s) => s.markStartupShown)
  const [expanded, setExpanded] = useState(false)

  useEffect(() => {
    if (!dialog) setExpanded(false)
  }, [dialog])

  useEffect(() => {
    if (dialog?.mode === 'startup') void markStartupShown()
  }, [dialog, markStartupShown])

  const locale = SupportedUiLocaleSchema.catch('en').parse(
    i18n.resolvedLanguage || i18n.language || 'en'
  )
  const notes = dialog ? resolveLocalizedReleaseNotes(dialog.notes, locale) : null

  return (
    <Dialog open={dialog !== null} onOpenChange={(open) => !open && close()}>
      {dialog && notes && (
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {t('updates.whatsNew', {
                version: dialog.notes.version,
                defaultValue: 'What’s new in Cowoo v{{version}}'
              })}
            </DialogTitle>
            <DialogDescription>
              {t('releaseNotes.description', 'Here are the key changes in this update.')}
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-lg border border-border/70 bg-muted/35 p-4">
            <ul className="space-y-2.5">
              {notes.highlights.map((highlight) => (
                <li
                  key={highlight}
                  className="flex gap-2.5 text-sm leading-relaxed text-foreground"
                >
                  <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" />
                  <span>{highlight}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-3">
            <Button
              variant="ghost"
              size="sm"
              className="-ml-2 text-muted-foreground"
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded
                ? t('releaseNotes.hideFullNotes', 'Hide full release notes')
                : t('releaseNotes.showFullNotes', 'Show full release notes')}
              <ChevronDown
                className={cn('size-3.5 transition-transform', expanded && 'rotate-180')}
              />
            </Button>
            {expanded && (
              <div className="mt-3 max-h-[38vh] overflow-y-auto border-t border-border/70 pt-3">
                <ReleaseNotesMarkdown>{notes.fullNotes}</ReleaseNotesMarkdown>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button onClick={close}>{t('releaseNotes.dismiss', 'Got it')}</Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  )
}
