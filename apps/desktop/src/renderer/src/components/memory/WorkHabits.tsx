import type { ProfileVisibility, UserProfileView, WorkHabitView } from '@cowoo/shared'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Eye, Sparkles, UsersRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useWorkspaceStore } from '@/state/workspace-store'
import { EvidenceLinks } from './EvidenceLinks'
import { useMemoryAction } from './memory-client'

type Props = {
  subject: string
  profile: UserProfileView
  value: ProfileVisibility
  habit?: WorkHabitView
}
export function ProfileSharing({ subject, profile, value, habit }: Props) {
  const { t } = useTranslation()
  const { busy, error, run } = useMemoryAction()
  const [forget, ask] = useState(false)
  const project = useWorkspaceStore((s) => s.projects.find((p) => p.id === habit?.projectId)?.name)
  const save = (visibility: string) =>
    void run(
      '/api/owner/profile/visibility',
      { revision: profile.revision, sharingVersion: profile.sharingVersion, subject, visibility },
      () => ask(false)
    )
  const pending = habit && !habit.confirmed && habit.visibility === 'woo'
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      <Select disabled={busy} value={habit?.projectId || pending ? '' : value} onValueChange={save}>
        <SelectTrigger
          className="h-6 w-fit min-w-0 max-w-full gap-1 border-0 bg-transparent px-1 text-[11px] text-muted-foreground hover:bg-accent data-[placeholder]:text-brand-text [&>span]:truncate"
          aria-label={t('recall.audience')}
        >
          <Eye className="size-3 shrink-0" />
          <SelectValue
            placeholder={
              habit?.projectId
                ? [
                    project,
                    habit.visibility === 'lead' ? t('connectors.projectLead') : t('habits.project')
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : t('habits.confirm')
            }
          />
        </SelectTrigger>
        <SelectContent>
          {['woo', 'lead', 'team'].map((v) => (
            <SelectItem key={v} value={v}>
              {t('habits.' + v)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {habit && !forget && (
        <Button
          disabled={busy}
          className="ml-auto text-muted-foreground hover:text-destructive"
          variant="ghost"
          size="xs"
          onClick={() => ask(true)}
        >
          {t('recall.forget')}
        </Button>
      )}
      {forget && (
        <div className="w-full space-y-1">
          <p>{t('habits.suppress')}</p>
          <Button disabled={busy} variant="destructive" size="xs" onClick={() => save('forgotten')}>
            {t('recall.forget')}
          </Button>
          <Button variant="ghost" size="xs" onClick={() => ask(false)}>
            {t('common.cancel')}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {t('recall.' + error)}
        </p>
      )}
    </div>
  )
}

export function WorkHabits({ profile }: { profile: UserProfileView }) {
  const { t } = useTranslation()
  return (
    <>
      {(['pending', 'shared', 'woo'] as const).map((group) => {
        const rows = profile.habits.filter(
          (h) => group === (h.visibility !== 'woo' ? 'shared' : h.confirmed ? 'woo' : 'pending')
        )
        if (!rows.length) return null
        const Icon = group === 'pending' ? Sparkles : group === 'woo' ? Eye : UsersRound
        return (
          <section key={group} className="mb-5 space-y-3 px-1">
            <h3 className="flex items-center gap-1.5 font-semibold">
              <Icon className="size-3.5 text-brand-text" />
              {t('habits.' + group)}
            </h3>
            {rows.map((h) => (
              <div
                className="space-y-1.5 border-b border-border/50 pb-2 last:border-0"
                key={h.habit}
              >
                <p className="leading-relaxed">{t('habits.' + h.habit)}</p>
                {!!h.evidence.length && (
                  <details className="text-[11px] text-muted-foreground">
                    <summary className="cursor-pointer">
                      {t('habits.basis', { projects: h.projects, observations: h.observations })}
                    </summary>
                    <EvidenceLinks entries={h.evidence} />
                  </details>
                )}
                <ProfileSharing
                  subject={'habit:' + h.habit}
                  profile={profile}
                  value={h.visibility}
                  habit={h}
                />
              </div>
            ))}
          </section>
        )
      })}
    </>
  )
}
