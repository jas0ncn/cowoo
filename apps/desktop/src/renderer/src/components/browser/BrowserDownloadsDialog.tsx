import { Download, FolderOpen, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useBrowserStore } from '@/state/browser-store'

interface BrowserDownloadsDialogProps {
  readonly open: boolean
  onOpenChange(open: boolean): void
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function BrowserDownloadsDialog({ open, onOpenChange }: BrowserDownloadsDialogProps) {
  const { t } = useTranslation()
  const downloads = useBrowserStore((s) => s.downloads)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[75vh] max-w-lg flex-col">
        <DialogHeader>
          <DialogTitle>{t('browser.downloads', 'Downloads')}</DialogTitle>
        </DialogHeader>

        <div className="min-h-40 flex-1 divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {downloads.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground">
              {t('browser.downloadsEmpty', 'No downloads in this session yet.')}
            </div>
          ) : (
            downloads.map((item) => {
              const progress =
                item.totalBytes > 0
                  ? Math.min(100, Math.round((item.receivedBytes / item.totalBytes) * 100))
                  : 0
              return (
                <div key={item.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <Download className="size-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-foreground">
                        {item.filename}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {item.state === 'progressing'
                          ? `${formatBytes(item.receivedBytes)} / ${item.totalBytes ? formatBytes(item.totalBytes) : '?'} (${progress}%)`
                          : item.state === 'completed'
                            ? `${formatBytes(item.receivedBytes)} · ${t('browser.downloadCompleted', 'Completed')}`
                            : t('browser.downloadCancelled', 'Cancelled')}
                      </div>
                    </div>
                  </div>
                  {item.state === 'progressing' ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t('common.cancel', 'Cancel')}
                      onClick={() => void window.cowooDesktop?.browser?.cancelDownload(item.id)}
                    >
                      <X className="size-3.5" />
                    </Button>
                  ) : item.state === 'completed' && item.savePath ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t('browser.revealFile', 'Show in folder')}
                      title={t('browser.revealFile', 'Show in folder')}
                      onClick={() => void window.cowooDesktop?.revealInFileManager?.(item.savePath)}
                    >
                      <FolderOpen className="size-3.5" />
                    </Button>
                  ) : null}
                </div>
              )
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
