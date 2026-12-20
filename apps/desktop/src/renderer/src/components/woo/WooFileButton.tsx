import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MarkdownEditor } from '@/components/markdown/MarkdownEditor'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import { DaemonRequestError, daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'

interface FileSnapshot {
  content: string | null
  version: string
}
export function WooFileButtons() {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const path = '/api/woo/files/identity'
  const title = t('woo.identity')
  const description = t('woo.privateVisibility')
  const [open, setOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<FileSnapshot>()
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<'load' | 'save' | 'conflict'>()

  const dirty = snapshot && draft !== (snapshot.content ?? '')

  const load = useCallback(
    (signal?: AbortSignal) => {
      if (!daemon) return
      setError(undefined)
      void daemonFetch<FileSnapshot>(daemon, path, { signal })
        .then((next) => {
          setSnapshot(next)
          setDraft(next.content ?? '')
        })
        .catch(() => {
          if (!signal?.aborted) setError('load')
        })
    },
    [daemon, path]
  )

  useEffect(() => {
    if (!open || snapshot) return
    const controller = new AbortController()
    load(controller.signal)
    return () => controller.abort()
  }, [open, snapshot, load])

  const save = async () => {
    if (!daemon || !snapshot) return
    setSaving(true)
    setError(undefined)
    try {
      const result = await daemonFetch<Pick<FileSnapshot, 'version'>>(daemon, path, {
        method: 'PUT',
        body: JSON.stringify({ content: draft, expectedVersion: snapshot.version })
      })
      setSnapshot({ version: result.version, content: draft })
    } catch (cause) {
      const status = cause instanceof DaemonRequestError ? cause.status : 0
      setError(status === 409 ? 'conflict' : 'save')
    } finally {
      setSaving(false)
    }
  }
  const errorText =
    error === 'load'
      ? t('woo.fileLoadError', 'Could not load the file.')
      : error === 'conflict'
        ? t(
            'woo.fileConflict',
            'This file changed since you opened it. Copy your edits before reloading the saved version.'
          )
        : t('woo.fileSaveError', 'Could not save the file. Your edits are still in the editor.')

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (saving) return
        setOpen(next)
        if (!next && !dirty) setSnapshot(undefined)
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={!daemon}>
          {title}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="mb-2 text-sm text-destructive">
            {errorText}
          </p>
        )}
        {snapshot ? (
          <MarkdownEditor
            value={draft}
            ariaLabel={title}
            readOnly={saving}
            className="h-[min(40vh,22rem)] rounded-md border border-border"
            onChange={(value) => {
              setDraft(value)
              if (error !== 'conflict') setError(undefined)
            }}
          />
        ) : !error ? (
          <p role="status">{t('common.loading', 'Loading…')}</p>
        ) : null}
        <DialogFooter>
          {error === 'load' && (
            <Button variant="outline" onClick={() => load()}>
              {t('woo.retry', 'Retry')}
            </Button>
          )}
          {error === 'conflict' && (
            <Button variant="outline" onClick={() => load()}>
              {t('woo.discardAndReload', 'Discard edits and reload')}
            </Button>
          )}
          <Button disabled={!dirty || saving || error === 'conflict'} onClick={() => void save()}>
            {t('common.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
