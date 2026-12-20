import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'
import { invalidateMemories, memoryBase } from './memory-client'
import { MemoryPanel } from './MemoryPanel'

export function AgentMemoryDialog({
  agent,
  disabled,
  refresh
}: {
  agent: string
  disabled: boolean
  refresh: () => void
}) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const file = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState('')
  const [pending, setPending] = useState<File>()
  const busy = status === 'busy'
  async function transfer(input?: File) {
    if (!daemon || busy) return
    setStatus('busy')
    try {
      const base = memoryBase(agent)
      if (input) {
        if (input.size > 32 * 1024 * 1024) throw new Error()
        await daemonFetch(daemon, base + '/import', { method: 'POST', body: await input.text() })
        invalidateMemories()
        setPending(undefined)
        setStatus('imported')
      } else {
        const bundle = await daemonFetch(daemon, base + '/export')
        const link = document.createElement('a')
        link.href = URL.createObjectURL(
          new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' })
        )
        link.download = 'cowoo-memory.json'
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 1000)
        setStatus('')
      }
    } catch {
      setStatus('failed')
    }
  }
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          setPending(undefined)
          setStatus('')
          refresh()
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={disabled || !daemon}>
          {t('recall.manage')}
        </Button>
      </DialogTrigger>
      <DialogContent
        className="flex h-[min(80vh,40rem)] max-w-lg flex-col gap-1"
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>{t('recall.manage')}</DialogTitle>
        </DialogHeader>
        <MemoryPanel agent={agent} />
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3 text-xs">
          <input
            ref={file}
            hidden
            type="file"
            accept=".json"
            onChange={(e) => {
              setPending(e.target.files?.[0])
              e.target.value = ''
              setStatus('')
            }}
          />
          {pending ? (
            <>
              <p className="w-full break-all">
                {pending.name} · {t('recall.replace')}
              </p>
              <Button disabled={busy} size="xs" onClick={() => void transfer(pending)}>
                {t('recall.confirm')}
              </Button>
              <Button
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() => setPending(undefined)}
              >
                {t('common.cancel')}
              </Button>
            </>
          ) : (
            <>
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => file.current?.click()}
              >
                {t('recall.import')}
              </Button>
              <Button size="xs" variant="outline" disabled={busy} onClick={() => void transfer()}>
                {t('recall.export')}
              </Button>
            </>
          )}
          {status && (
            <span role="status">
              {t(status === 'busy' ? 'common.loading' : 'recall.' + status)}
            </span>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
