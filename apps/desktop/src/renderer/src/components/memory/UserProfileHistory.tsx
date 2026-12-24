import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  UserProfileHistory as ProfileHistory,
  UserProfileRevision,
  UserProfileView as ProfileView
} from '@cowoo/shared'
import { useMemoryQuery } from './memory-client'
import { diffProfileLines } from './profile-line-diff'

export function UserProfileHistory({ current }: { current: ProfileView }) {
  const { t } = useTranslation()
  const { data } = useMemoryQuery<ProfileHistory>('/api/owner/profile/history')
  const [selected, select] = useState<number>()
  const detail = useMemoryQuery<UserProfileRevision>(
    selected ? '/api/owner/profile/history/' + selected : null
  )
  const items = data?.items ?? []
  const diff = detail.data ? diffProfileLines(detail.data.markdown, current.markdown) : []
  return (
    <section className="mt-4 space-y-2 border-t border-border/60 pt-3 text-muted-foreground">
      <h3 className="font-medium">{t('recall.profileHistory')}</h3>
      {items.length === 0 ? (
        <p>{t('recall.profileHistoryEmpty')}</p>
      ) : (
        <div className="space-y-1">
          {items.map((item) => (
            <button
              key={item.revision}
              type="button"
              onClick={() => select(selected === item.revision ? undefined : item.revision)}
              className="block w-full rounded-md px-1.5 py-1 text-left hover:bg-accent data-[active=true]:bg-accent"
              data-active={selected === item.revision}
            >
              v{item.revision} · {new Date(item.createdAt).toLocaleString()}
            </button>
          ))}
        </div>
      )}
      {selected && detail.data && (
        <div className="space-y-1">
          <p className="font-medium">{t('recall.profileDiffCurrent')}</p>
          {diff.every((line) => line.kind === 'same') && <p>{t('recall.profileNoDiff')}</p>}
          {diff.some((line) => line.kind !== 'same') && (
            <div className="max-h-64 overflow-y-auto rounded-md bg-muted/50 p-2 font-mono text-[11px] leading-relaxed">
              {diff.map((line, index) => (
                <p
                  key={index}
                  className={
                    line.kind === 'added'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : line.kind === 'removed'
                        ? 'text-destructive'
                        : 'text-muted-foreground'
                  }
                >
                  {line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' '} {line.text}
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
