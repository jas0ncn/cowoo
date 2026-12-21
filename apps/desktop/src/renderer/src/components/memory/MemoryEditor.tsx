import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MemoryRecord } from '@cowoo/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter
} from '@/components/ui/dialog'
import { useMemoryAction } from './memory-client'

export function MemoryEditor({ entry, close }: { entry?: MemoryRecord; close: () => void }) {
  const { t } = useTranslation()
  const [title, setTitle] = useState(entry?.title ?? '')
  const [content, setContent] = useState(entry?.content ?? '')
  const [expiresAt, expire] = useState(entry?.expiresAt ?? null)
  const canClassify = !entry || entry.kind === 'fact' || entry.kind === 'preference'
  const [preference, setPreference] = useState(entry?.kind === 'preference')
  const [pinned, pin] = useState(entry?.pinned ?? false)
  const { run, busy, error } = useMemoryAction()
  function save() {
    const kind = preference ? 'preference' : 'fact'
    const patch = { title, content, pinned, expiresAt }
    if (entry)
      void run(
        '/api/memories/' + entry.id + '/correct',
        {
          revision: entry.revision,
          patch: canClassify && entry.kind !== kind ? { ...patch, kind } : patch
        },
        close
      )
    else void run('/api/memories', { draft: { ...patch, kind, form: 'fact' } }, close)
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) close()
      }}
    >
      <DialogContent className="max-w-lg" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t(entry ? 'recall.edit' : 'common.add')}</DialogTitle>
        </DialogHeader>
        <Input
          maxLength={240}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t('recall.title')}
          aria-label={t('recall.title')}
        />
        <textarea
          className="min-h-32 rounded-md border border-input bg-background p-3 text-sm"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          aria-label={t('agent.tabMemory')}
        />
        {canClassify && (
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={preference}
              onChange={(e) => setPreference(e.target.checked)}
            />
            {t('recall.workingPreference')}
          </label>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={pinned} onChange={(e) => pin(e.target.checked)} />
            {t('recall.pin')}
          </label>
          <label>
            {t('recall.expiry')}{' '}
            <input
              type="date"
              className="rounded border border-input p-1"
              value={
                expiresAt === null
                  ? ''
                  : new Date(expiresAt - new Date(expiresAt).getTimezoneOffset() * 60000)
                      .toISOString()
                      .slice(0, 10)
              }
              onChange={(e) =>
                expire(e.target.value ? new Date(e.target.value + 'T23:59:59').getTime() : null)
              }
            />
          </label>
        </div>
        {entry && <p className="text-xs text-muted-foreground">{t('recall.reapprove')}</p>}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {t('recall.' + error)}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button disabled={busy || !title.trim() || !content.trim()} onClick={save}>
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
