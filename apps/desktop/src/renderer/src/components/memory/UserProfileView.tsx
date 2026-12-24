import type { UserProfileView as ProfileView } from '@cowoo/shared'
import { LoaderCircle, RefreshCw } from 'lucide-react'
import Markdown from 'react-markdown'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { invalidateMemories, useMemoryAction, useMemoryQuery } from './memory-client'
import { UserProfileHistory } from './UserProfileHistory'

export function UserProfileView() {
  const { t } = useTranslation()
  const { data, error } = useMemoryQuery<ProfileView>('/api/owner/profile')
  const { run, busy, error: actionError } = useMemoryAction()
  const running = busy || data?.running
  const sourceTitles = new Map(
    (data?.sources ?? []).map((source) => [source.id, source.title || source.id])
  )
  const items = data?.manifest.sections.flatMap((section) => section.items) ?? []
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 text-xs">
      <div className="flex items-center justify-between gap-2 pb-2">
        <h2 className="text-sm font-semibold">{t('recall.profileTitle')}</h2>
        <Button
          size="xs"
          variant="outline"
          disabled={!!running}
          onClick={() => void run('/api/owner/profile/refresh', {}, invalidateMemories)}
        >
          {running ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
          {t('recall.profileRefresh')}
        </Button>
      </div>
      <p role="status" className="pb-3 text-muted-foreground">
        {running
          ? data?.progress
            ? t('recall.profileRunningProgress', {
                done: data.progress.completed,
                total: data.progress.total
              })
            : t('recall.profileRunning')
          : data?.lastError
            ? t('recall.profileFailed')
            : data?.pending
              ? t('recall.profilePending')
              : data?.updatedAt
                ? `${t('recall.profileUpdated')} · ${new Date(data.updatedAt).toLocaleString()}`
                : ''}
      </p>
      {(error || actionError) && (
        <p role="alert" className="pb-3 text-destructive">
          {t('recall.profileFailed')}
        </p>
      )}
      {!data && !error && <p className="p-4 text-muted-foreground">{t('common.loading')}</p>}
      {data && !data.markdown.trim() && (
        <p className="py-10 text-center text-muted-foreground">{t('recall.profileEmpty')}</p>
      )}
      {data && data.markdown.trim() && (
        <div className="text-xs leading-relaxed [&_h1]:mb-2 [&_h1]:text-sm [&_h1]:font-semibold [&_h2]:mt-3 [&_h2]:mb-1 [&_h2]:font-semibold [&_li]:ml-4 [&_li]:list-disc [&_ul]:space-y-1">
          <Markdown>{data.markdown}</Markdown>
        </div>
      )}
      {data && items.length > 0 && (
        <section className="mt-4 space-y-2 border-t border-border/60 pt-3 text-muted-foreground">
          <h3 className="font-medium">{t('recall.profileSources')}</h3>
          {items.map((item, index) => (
            <div key={index} className="space-y-0.5">
              <p className="text-foreground">{item.text}</p>
              <p className="truncate text-[11px]">
                {item.sources.map((source) => sourceTitles.get(source.id) ?? source.id).join(' · ')}
              </p>
            </div>
          ))}
        </section>
      )}
      {data && <UserProfileHistory current={data} />}
    </div>
  )
}
