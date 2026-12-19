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

type WooFile = 'shared-notes' | 'follow-ups' | 'identity' | 'memory'

interface FileSnapshot {
  content: string | null
  version: string
  draft?: string | null
  measure?: { needsCompaction: boolean }
}

export function WooFileButton({ file }: { file: WooFile }) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const path = `/api/woo/files/${file}`
  const titles = {
    'shared-notes': t('woo.userProfile', 'Shared preferences'),
    'follow-ups': t('woo.followUps', 'Follow-ups · FOLLOW_UPS.md'),
    identity: t('woo.identity', 'Woo identity · IDENTITY.md'),
    memory: t('woo.privateMemory', 'Private memory · MEMORY.md')
  }
  const title = titles[file]
  const description =
    file === 'shared-notes'
      ? t('woo.profileVisibility', 'Shared with Agents working on your behalf.')
      : t('woo.privateVisibility', 'Visible to you and Woo.')
  const [open, setOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<FileSnapshot>()
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<'load' | 'save' | 'conflict' | 'limit'>()
  const [review, setReview] = useState(false)
  const dirty = snapshot && draft !== (snapshot.content ?? '')

  const load = useCallback(
    (signal?: AbortSignal) => {
      if (!daemon) return
      setError(undefined)
      void daemonFetch<FileSnapshot>(daemon, path, { signal })
        .then((next) => {
          setSnapshot(next)
          setDraft(next.draft ?? next.content ?? '')
          setReview(Boolean(next.measure?.needsCompaction))
          setError(next.draft != null ? 'limit' : undefined)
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
      const result = await daemonFetch<Pick<FileSnapshot, 'version' | 'measure'>>(daemon, path, {
        method: 'PUT',
        body: JSON.stringify({ content: draft, expectedVersion: snapshot.version })
      })
      setSnapshot({ version: result.version, content: draft })
      setReview(Boolean(result.measure?.needsCompaction))
    } catch (cause) {
      const status = cause instanceof DaemonRequestError ? cause.status : 0
      setError(status === 409 ? 'conflict' : status === 422 ? 'limit' : 'save')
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
        : error === 'limit'
          ? t(
              'woo.profileLimit',
              'The profile exceeds 60 lines or 4,000 characters. Your draft is saved. Agents continue using the previous profile.'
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
        {review && !error && (
          <p className="mt-2 text-xs text-muted-foreground">
            {t(
              'woo.profileReview',
              'The saved profile has reached 40 lines. Review it for entries that can be combined.'
            )}
          </p>
        )}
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

export function WooFileButtons({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <WooFileButton file="shared-notes" />
      <WooFileButton file="follow-ups" />
      {!compact && (
        <>
          <WooFileButton file="identity" />
          <WooFileButton file="memory" />
        </>
      )}
    </div>
  )
}
