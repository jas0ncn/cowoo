import { useState } from 'react'
import type { MemoryPage, UserProfileView as ProfileView } from '@cowoo/shared'
import { BookOpen, LoaderCircle, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useMemoryAction, useMemoryQuery } from './memory-client'
import { ProfileSharing, WorkHabits } from './WorkHabits'
import { UserProfileHistory } from './UserProfileHistory'

function refreshAfter(data: ProfileView) {
  if (data.running) return 2000
  if (!data.pending || data.dueAt === null) return null
  return Math.max(1000, Math.min(60000, data.dueAt - Date.now() + 250))
}

export function UserProfileView({ onSource }: { onSource: (id: string) => void }) {
  const { t, i18n } = useTranslation()
  const { data, error } = useMemoryQuery<ProfileView>('/api/owner/profile', refreshAfter)
  const { run, busy, error: actionError } = useMemoryAction()
  const [history, showHistory] = useState(false)
  const candidates = useMemoryQuery<MemoryPage>('/api/memories/candidates?limit=1')
  const suggestion = candidates.data?.items[0]
  const running = busy || data?.running
  const sourceTitles = new Map((data?.sources ?? []).map((source) => [source.id, source.title]))
  const prefs = data?.preferences
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 text-xs">
      <div className="flex items-center justify-between gap-2 pb-2">
        <p role="status" className="min-w-0 text-[11px] text-muted-foreground">
          {running
            ? data?.progress
              ? t(
                  data.progress.phase === 'map'
                    ? 'recall.profileRunningProgress'
                    : 'recall.profileMerging',
                  {
                    done: data.progress.completed,
                    total: data.progress.total
                  }
                )
              : t('recall.profileRunning')
            : data?.lastError
              ? t('recall.profileFailed')
              : data?.pending
                ? t('recall.profilePending')
                : data?.updatedAt
                  ? `${t('recall.profileUpdated')} · ${new Date(data.updatedAt).toLocaleString(i18n.resolvedLanguage, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`
                  : ''}
        </p>
        <Button
          size="xs"
          variant="ghost"
          disabled={!!running || !data}
          onClick={() => void run('/api/owner/profile/refresh', {})}
        >
          {running ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
          {t('recall.profileRefresh')}
        </Button>
      </div>
      {(error || actionError) && (
        <p role="alert" className="pb-3 text-destructive">
          {t('recall.profileFailed')}
        </p>
      )}
      {!data && !error && <p className="p-4 text-muted-foreground">{t('common.loading')}</p>}
      {suggestion && !('shared' in suggestion) && (
        <button
          type="button"
          onClick={() => onSource(suggestion.id)}
          className="mb-4 block w-full cursor-pointer rounded-xl bg-accent/60 p-3 text-left leading-relaxed hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex justify-between gap-2 font-medium text-brand-text">
            {t('habits.check')}
            <span aria-hidden>→</span>
          </span>
          <span className="mt-1 line-clamp-3 whitespace-pre-wrap [overflow-wrap:anywhere]">
            {suggestion.content}
          </span>
        </button>
      )}
      {!suggestion && data && !data.habits.length && !data.markdown.trim() && (
        <p className="py-10 text-center text-muted-foreground">{t('recall.profileEmpty')}</p>
      )}
      {prefs && (
        <section className="mb-4 space-y-1.5 rounded-xl bg-muted/50 p-3 leading-relaxed [overflow-wrap:anywhere]">
          <h3 className="font-medium">{prefs.name || t('wooSetup.preferences')}</h3>
          <p className="text-muted-foreground">
            {[prefs.workStyle, prefs.temperament, prefs.replyFormat, prefs.tone]
              .map((value) => t('wooSetup.' + value))
              .join(' · ')}
          </p>
          <ProfileSharing subject="settings" profile={data} value={data.settingsVisibility} />
          {prefs.about && (
            <div className="border-t border-border/60 pt-2">
              <span className="text-muted-foreground">{t('habits.woo')}</span>
              <p className="whitespace-pre-wrap">{prefs.about}</p>
            </div>
          )}
        </section>
      )}
      {data && <WorkHabits profile={data} />}
      {data?.manifest.sections.map((section) => (
        <section key={section.id} className="mb-5 space-y-2 px-1">
          <h3 className="font-semibold">
            {t('recall.profileSection_' + (section.id === 'other' ? 'otherTitle' : section.id))}
          </h3>
          {section.items.map((item) => (
            <div key={item.text} className="space-y-1">
              <p className="leading-relaxed [overflow-wrap:anywhere]">{item.text}</p>
              <div className="flex flex-wrap items-center gap-1">
                {item.subject && (
                  <ProfileSharing subject={item.subject} profile={data} value={item.visibility} />
                )}
                {item.sources.map((source) => (
                  <Button
                    size="xs"
                    variant="ghost"
                    key={source.id}
                    className="max-w-full bg-muted/40"
                    onClick={() => onSource(source.id)}
                  >
                    <BookOpen className="size-3" />
                    <span className="truncate">
                      {sourceTitles.get(source.id) || t('recall.profileSources')}
                    </span>
                  </Button>
                ))}
              </div>
            </div>
          ))}
        </section>
      ))}
      {data && (
        <details
          onToggle={(e) => showHistory(e.currentTarget.open)}
          className="mt-4 border-t border-border/60 pt-3"
        >
          <summary className="cursor-pointer text-muted-foreground">
            {t('recall.profileHistory')}
          </summary>
          {history && <UserProfileHistory current={data} />}
        </details>
      )}
    </div>
  )
}
