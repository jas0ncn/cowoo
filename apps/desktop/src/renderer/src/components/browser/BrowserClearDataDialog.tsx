import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'

interface BrowserClearDataDialogProps {
  readonly open: boolean
  onOpenChange(open: boolean): void
}

export function BrowserClearDataDialog({ open, onOpenChange }: BrowserClearDataDialogProps) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [selected, setSelected] = useState({
    history: true,
    cookies: true,
    cache: true,
    storage: false
  })
  const [clearing, setClearing] = useState(false)

  const nothingSelected =
    !selected.history && !selected.cookies && !selected.cache && !selected.storage

  async function handleClear() {
    if (nothingSelected || clearing) return
    setClearing(true)
    try {
      if (selected.history && daemon) {
        await daemonFetch(daemon, '/api/browser/history', { method: 'DELETE' })
      }
      if (selected.cookies || selected.cache || selected.storage) {
        await window.cowooDesktop?.browser?.clearBrowsingData({
          history: false,
          cookies: selected.cookies,
          cache: selected.cache,
          storage: selected.storage
        })
      }
      onOpenChange(false)
    } finally {
      setClearing(false)
    }
  }

  const toggle = (key: keyof typeof selected) => (checked: boolean) =>
    setSelected((prev) => ({ ...prev, [key]: checked }))

  const options = [
    {
      key: 'history',
      checked: selected.history,
      toggle: toggle('history'),
      label: t('browser.clearHistoryLabel', 'Browsing history')
    },
    {
      key: 'cookies',
      checked: selected.cookies,
      toggle: toggle('cookies'),
      label: t('browser.clearCookiesLabel', 'Cookies and site sign-ins')
    },
    {
      key: 'cache',
      checked: selected.cache,
      toggle: toggle('cache'),
      label: t('browser.clearCacheLabel', 'Cached images and files')
    },
    {
      key: 'storage',
      checked: selected.storage,
      toggle: toggle('storage'),
      label: t('browser.clearStorageLabel', 'Site storage (localStorage, IndexedDB)')
    }
  ]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('browser.clearData', 'Clear browsing data')}</DialogTitle>
          <DialogDescription>
            {t(
              'browser.clearDataDescription',
              'Choose which embedded browser data to remove from this device.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2.5">
          {options.map((item) => (
            <label
              key={item.key}
              className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border px-3 py-2 text-xs text-foreground hover:bg-muted/40"
            >
              <input
                type="checkbox"
                checked={item.checked}
                onChange={(event) => item.toggle(event.target.checked)}
                className="size-3.5 accent-primary"
              />
              <span>{item.label}</span>
            </label>
          ))}
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={nothingSelected || clearing}
            onClick={() => void handleClear()}
          >
            {t('browser.clearConfirm', 'Clear data')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
