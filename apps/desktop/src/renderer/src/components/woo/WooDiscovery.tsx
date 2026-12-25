import { useState } from 'react'
import type { MemoryPage, UserProfileView } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { Sparkles } from 'lucide-react'
import { Button } from '../ui/button'
import { useMemoryAction, useMemoryQuery } from '../memory/memory-client'

export function WooDiscovery({ profile }: { profile: UserProfileView }) {
  const { t } = useTranslation()
  const { data } = useMemoryQuery<MemoryPage>('/api/memories/candidates?limit=10')
  const item = data?.items.find((entry) => !('shared' in entry) && entry.source === 'inferred')
  const suggestion = item && !('shared' in item) && item.source !== 'manual' ? item : null
  const habit = profile.habits
    .filter((h) => !h.confirmed && h.visibility === 'woo')
    .toSorted((a, b) => (b.lastConfirmedAt ?? 0) - (a.lastConfirmedAt ?? 0))[0]
  const { run, busy, error } = useMemoryAction()
  const [answer, setAnswer] = useState<boolean>()
  if (!suggestion && !habit && answer === undefined) return null
  const decide = (yes: boolean) => {
    const done = () => setAnswer(yes)
    if (suggestion) {
      void run(
        '/api/memories/' + encodeURIComponent(suggestion.id) + (yes ? '/confirm' : '/dismiss'),
        { id: suggestion.id, revision: suggestion.revision },
        done
      )
    } else if (habit) {
      void run(
        '/api/owner/profile/visibility',
        {
          subject: 'habit:' + habit.habit,
          visibility: yes ? 'woo' : 'dismiss',
          sharingVersion: profile.sharingVersion,
          revision: profile.revision
        },
        done
      )
    }
  }
  return (
    <section className="mt-6 rounded-xl bg-brand-text/5 px-3.5 py-3">
      <h3 className="mb-1 flex items-center gap-1.5 font-medium text-brand-text">
        <Sparkles className="size-4" />
        {t('letter.discovery')}
      </h3>
      {answer !== undefined ? (
        <p role="status">{t(answer ? 'recall.recorded' : 'letter.thanks')}</p>
      ) : (
        <>
          <p>{suggestion?.content ?? t('habits.' + habit?.habit)}</p>
          <div className="-ml-2 mt-2 flex flex-wrap gap-1">
            <Button size="sm" variant="link" disabled={busy} onClick={() => decide(true)}>
              {t('letter.yes')}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => decide(false)}>
              {t('letter.no')}
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {t('recall.' + error)}
            </p>
          )}
        </>
      )}
    </section>
  )
}
