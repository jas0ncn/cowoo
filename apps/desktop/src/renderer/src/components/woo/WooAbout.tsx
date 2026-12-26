import { useEffect, useState } from 'react'
import type { UserProfileView, WooLetterView } from '@cowoo/shared'
import { ArrowLeft, ArrowRight, ArrowUpRight, PencilLine } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useWorkspaceStore } from '@/state/workspace-store'
import { Button } from '../ui/button'
import { MemoryPanel } from '../memory/MemoryPanel'
import { useMemoryAction, useMemoryQuery, useOwnerProfile } from '../memory/memory-client'
import { WooAvatar } from './WooAvatar'
import { WooDiscovery } from './WooDiscovery'

function refresh(view: WooLetterView) {
  return view.composing ? 2000 : 120000
}

export function WooAbout({ focus }: { focus?: { id: string } }) {
  const { t } = useTranslation()
  const [manage, show] = useState(!!focus)
  useEffect(() => show(!!focus), [focus])
  if (!manage) return <Letter manage={() => show(true)} />
  return (
    <>
      <Button
        className="mx-2 mt-2 self-start"
        variant="ghost"
        size="sm"
        onClick={() => show(false)}
      >
        <ArrowLeft />
        {t('woo.aboutMe')}
      </Button>
      <MemoryPanel focus={focus} />
    </>
  )
}
function Letter({ manage }: { manage: () => void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage || 'en'
  const { data: profile, error } = useOwnerProfile()
  const { data } = useMemoryQuery<WooLetterView>(
    '/api/owner/profile/letter?locale=' + encodeURIComponent(locale),
    refresh
  )
  const prefs = profile?.preferences
  const memories = [
    ...new Set([
      ...(profile?.manifest.sections.flatMap((section) => section.items.map((item) => item.text)) ??
        []),
      ...(profile?.habits
        .filter((habit) => habit.confirmed && !habit.projectId)
        .map((habit) => t('habits.' + habit.habit)) ?? [])
    ])
  ].slice(0, 5)
  const busy = data?.composing || profile?.running
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-1 text-[13px] leading-6 [overflow-wrap:anywhere]">
        <header className="flex flex-col items-center gap-2 pt-4 pb-4">
          <WooAvatar className="size-16" activity={busy ? 'thinking' : 'idle'} />
        </header>
        {error ? (
          <p role="alert">{t('recall.failed')}</p>
        ) : !profile ? (
          <p role="status">{t('common.loading')}</p>
        ) : (
          <>
            <p className="text-center">
              {prefs?.name && t('letter.greeting', { name: prefs.name })}
              {data?.letter?.opening || t('letter.hello')}
            </p>
            {!!data?.recent.length && (
              <section className="mt-5">
                <h3 className="mb-1 font-semibold">{t('letter.recent')}</h3>
                {data.recent.map((item) => (
                  <button
                    key={item.threadId}
                    className="group -mx-1 flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                    title={item.project + ' · ' + item.title}
                    onClick={() =>
                      useWorkspaceStore.getState().selectThread(item.projectId, item.threadId)
                    }
                  >
                    <span className="size-1 shrink-0 rounded-full bg-brand-text/50" />
                    <span className="truncate">{item.title}</span>
                    <ArrowUpRight className="ml-auto size-3.5 shrink-0 text-muted-foreground group-hover:text-brand-text" />
                  </button>
                ))}
              </section>
            )}
            {memories.length > 0 && <Remembered profile={profile} memories={memories} />}
            <WooDiscovery profile={profile} />
            {busy && (
              <p role="status" className="mt-4 text-xs text-muted-foreground">
                {t('letter.writing')}
              </p>
            )}
          </>
        )}
      </div>
      <Button
        className="mx-4 my-2 h-auto max-w-full self-start whitespace-normal px-1 py-1"
        variant="ghost"
        size="sm"
        onClick={manage}
      >
        {t('letter.all')}
        <ArrowRight className="size-3.5" />
      </Button>
    </>
  )
}
function Remembered({ profile, memories }: { profile: UserProfileView; memories: string[] }) {
  const { t } = useTranslation()
  const heading = t('letter.remembered')
  const [draft, edit] = useState<string>()
  const [saved, ack] = useState(false)
  const { busy, error, run } = useMemoryAction()
  return (
    <section className="group mt-5">
      <div className="mb-1 flex items-center justify-between">
        <h3 className="font-semibold">{heading}</h3>
        {draft === undefined && (
          <Button
            aria-label={t('letter.correct') + ' · ' + heading}
            title={t('letter.correct')}
            className="ml-1 align-middle opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
            variant="ghost"
            size="icon-xs"
            onClick={() => {
              edit('')
              ack(false)
            }}
          >
            <PencilLine className="size-3.5" />
          </Button>
        )}
      </div>
      <ul className="list-disc space-y-1 pl-4 marker:text-brand-text/50">
        {memories.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
      {draft !== undefined && (
        <div className="mt-2">
          <textarea
            autoFocus
            aria-label={t('letter.correct')}
            className="min-h-20 w-full resize-y rounded-lg border border-input bg-background p-2 text-sm focus-visible:outline-ring"
            maxLength={500}
            disabled={busy}
            placeholder={t('letter.prompt')}
            value={draft}
            onChange={(e) => edit(e.target.value)}
          />
          <div className="flex flex-wrap justify-end gap-1">
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => edit(undefined)}>
              {t('common.cancel')}
            </Button>
            <Button
              size="sm"
              disabled={busy || !draft.trim()}
              onClick={() =>
                void run(
                  '/api/owner/profile/feedback',
                  { revision: profile.revision, title: heading, content: draft.trim() },
                  () => {
                    edit(undefined)
                    ack(true)
                  }
                )
              }
            >
              {t('letter.tell')}
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {t('recall.' + error)}
            </p>
          )}
        </div>
      )}
      {saved && (
        <p role="status" className="mt-1 text-xs text-brand-text">
          {t('recall.recorded')}
        </p>
      )}
    </section>
  )
}
