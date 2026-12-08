import type { Project } from '@cowoo/shared'
import { CheckCircle2, Info, Loader2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
} from '@/components/ui/dialog'
import { useWorkspaceStore } from '@/state/workspace-store'

function hasInvalidChar(segment: string): boolean {
  for (let i = 0; i < segment.length; i++) {
    if (segment.charCodeAt(i) < 32 || '<>:"|?*'.includes(segment[i]!)) return true
  }
  return false
}

function validateFolderInput(raw: string): { normalized: string; valid: boolean } {
  const normalized = raw
    .replace(/\\/g, '/')
    .trim()
    .replace(/^\/+|\/+$/g, '')
  if (!normalized) return { normalized: '', valid: false }
  const segments = normalized.split('/')
  const valid = segments.every(
    (seg) => Boolean(seg) && seg !== '.' && seg !== '..' && !hasInvalidChar(seg)
  )
  return { normalized, valid }
}

export function CreateThreadDirectoryDialog({
  project,
  open,
  onOpenChange
}: {
  readonly project: Project
  readonly open: boolean
  onOpenChange(open: boolean): void
}) {
  const { t } = useTranslation()
  const createThread = useWorkspaceStore((s) => s.createThread)
  const rootRepo = project.repos[0]
  const rootName = rootRepo?.name ?? project.name
  const inputRef = useRef<HTMLInputElement>(null)

  const [folderPath, setFolderPath] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setFolderPath('')
    setError(null)
    const frame = requestAnimationFrame(() => inputRef.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [open])

  const { normalized, valid } = validateFolderInput(folderPath)
  const hasInvalidChars = folderPath.trim().length > 0 && !valid

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!valid || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      await createThread(project.id, undefined, undefined, { mode: 'create', path: normalized })
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!submitting) onOpenChange(next)
      }}
    >
      <DialogContent className="max-w-[420px]">
        <form onSubmit={(e) => void handleSubmit(e)}>
          <DialogTitle>{t('localWorkspace.createDialogTitle', 'New working folder')}</DialogTitle>
          <DialogDescription className="mt-1">
            {t('localWorkspace.createDialogDescription', {
              project: rootName,
              defaultValue: 'Create a folder inside {{project}} and start a new thread there.'
            })}
          </DialogDescription>

          <div className="mt-3.5 flex h-9 items-stretch overflow-hidden rounded-lg border border-input bg-muted/40 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20">
            <span className="flex shrink-0 items-center border-r border-border bg-white/5 px-2.5 font-mono text-xs text-muted-foreground">
              {rootName} /
            </span>
            <input
              ref={inputRef}
              type="text"
              value={folderPath}
              disabled={submitting}
              onChange={(e) => {
                setFolderPath(e.target.value)
                if (error) setError(null)
              }}
              placeholder={t('localWorkspace.createPlaceholder', 'e.g. research/video')}
              maxLength={240}
              className="min-w-0 flex-1 bg-transparent px-2.5 font-mono text-[12.5px] text-foreground placeholder:text-muted-foreground outline-none"
            />
          </div>

          {normalized && valid && (
            <div className="mt-2 flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <CheckCircle2 className="size-3.5 shrink-0 text-status-ready" />
              <span className="truncate">
                {t('localWorkspace.willCreatePath', 'Will create')}{' '}
                <span className="font-mono text-foreground">
                  {rootRepo ? `${rootRepo.path}/${normalized}` : `${rootName}/${normalized}`}
                </span>
              </span>
            </div>
          )}

          {hasInvalidChars && (
            <p role="alert" className="mt-2 text-xs text-destructive">
              {t(
                'localWorkspace.invalidFolderName',
                'Enter a valid relative folder path without ".." or special characters.'
              )}
            </p>
          )}

          {error && (
            <p
              role="alert"
              className="mt-2 rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
            >
              {error}
            </p>
          )}

          <div className="mt-3 flex items-start gap-2 rounded-lg border border-border/70 bg-muted/25 px-2.5 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0" />
            <span>
              {t(
                'localWorkspace.createSafetyHint',
                'The working folder is locked once the thread is created. Deleting the thread only removes chat history and never deletes your folder.'
              )}
            </span>
          </div>

          <DialogFooter className="mt-4">
            <Button
              type="button"
              variant="ghost"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              {t('common.cancel', 'Cancel')}
            </Button>
            <Button type="submit" disabled={submitting || !valid}>
              {submitting && <Loader2 className="size-3.5 animate-spin" />}
              {t('localWorkspace.createAndStartButton', 'Create & start thread')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
