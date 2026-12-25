import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MemoryPage, MemoryProposal } from '@cowoo/shared'
import { Pin, Plus, Settings2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useUiShellStore } from '@/state/ui-shell-store'
import { MemoryCategory } from './MemoryCategory'

import { MemoryDetails } from './MemoryDetails'
import { MemoryEditor } from './MemoryEditor'
import { UserProfileView } from './UserProfileView'
import { invalidateMemories, memoryBase, useMemoryQuery } from './memory-client'

type Report = {
  ownerImportFailed: boolean
  failures: { agentId: string; source: string; reason: string }[]
}
export function MemoryPanel({ agent, focus }: { agent?: string; focus?: { id: string } }) {
  const { t } = useTranslation()
  const [tab, setTab] = useState(agent ? 'private' : 'profile')
  const [query, search] = useState('')
  const [offset, page] = useState(0)
  const [create, add] = useState(false)
  const [id, select] = useState(focus?.id)
  useEffect(() => select(focus?.id), [focus])
  const base = memoryBase(agent)
  function changeTab(value: string) {
    setTab(value)
    page(0)
    search('')
  }
  const review = tab === 'review'
  const profile = !agent && tab === 'profile'
  const params = new URLSearchParams({ offset: String(offset), limit: '15' })
  if (!review && !profile) {
    if (tab === 'archived') params.set('status', 'archived')
    else params.set('visibility', tab)
    if (query.trim()) params.set('query', query.trim())
  }
  const { data, error } = useMemoryQuery<MemoryPage>(
    id || profile ? null : (review ? '/api/memories/candidates' : base) + '?' + params
  )
  const proposals = useMemoryQuery<MemoryProposal[]>(base + '/proposals')
  useEffect(() => {
    if (!proposals.data?.length) return
    const first = Math.min(...proposals.data.map((p) => p.expiresAt))
    const timer = setTimeout(invalidateMemories, Math.max(50, first - Date.now() + 50))
    return () => clearTimeout(timer)
  }, [proposals.data])
  const { data: report } = useMemoryQuery<Report>(memoryBase() + '/import-report')
  const failed = agent ? report?.failures.filter((f) => f.agentId === agent) : []
  if (id)
    return (
      <MemoryDetails
        key={id}
        proposals={proposals.data ?? []}
        id={id}
        base={base}
        back={() => {
          select(undefined)
          page(0)
        }}
      />
    )
  return (
    <div className="flex min-h-0 flex-1 flex-col text-xs">
      {agent && (
        <div className="flex flex-wrap gap-0.5 px-2 pt-3">
          {['private', 'shared', 'archived'].map((k) => (
            <Button
              key={k}
              size="xs"
              className="px-1.5"
              aria-pressed={tab === k}
              variant={tab === k ? 'secondary' : 'ghost'}
              onClick={() => changeTab(k)}
            >
              {t('recall.' + k)}
            </Button>
          ))}
        </div>
      )}
      {!agent && (
        <div className="flex items-center gap-1 px-3 py-3">
          <MemoryCategory tab={tab} changeTab={changeTab} />
          <div className="flex-1" />
          {(profile || tab === 'private') && (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('habits.add')}
              title={t('habits.add')}
              onClick={() => add(true)}
            >
              <Plus />
            </Button>
          )}
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t('wooSetup.preferences')}
            title={t('wooSetup.preferences')}
            onClick={() => useUiShellStore.getState().openSettings('woo')}
          >
            <Settings2 />
          </Button>
        </div>
      )}
      {profile &&
        (report?.ownerImportFailed || proposals.data?.some((p) => p.expiresAt > Date.now())) && (
          <Button
            className="mx-3 mb-2"
            variant="outline"
            size="xs"
            onClick={() => changeTab('private')}
          >
            {t(report?.ownerImportFailed ? 'recall.importFailed' : 'recall.pending')} →
          </Button>
        )}
      {!review && !profile && (
        <div className="mx-3 mb-3 flex min-w-0 items-center gap-2">
          <Input
            type="search"
            maxLength={128}
            className="h-7.5 min-w-0 text-xs"
            value={query}
            placeholder={t('recall.search')}
            aria-label={t('recall.search')}
            onChange={(e) => {
              search(e.target.value)
              page(0)
            }}
          />
        </div>
      )}
      {profile ? (
        <UserProfileView onSource={select} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
          {!agent && (
            <p className="px-1 pb-3 text-xs leading-relaxed text-muted-foreground">
              {t('wooHints.' + tab)}
            </p>
          )}
          {((!agent && report?.ownerImportFailed) || !!failed?.length) && (
            <div role="alert" className="break-words text-destructive">
              {t('recall.importFailed')}
              {failed?.map((f) => (
                <p key={f.source}>
                  {f.source} · {f.reason}
                </p>
              ))}
            </div>
          )}
          {proposals.data
            ?.filter((p) => p.expiresAt > Date.now())
            .map((p, i) => (
              <Button key={p.proposalId} size="xs" variant="link" onClick={() => select(p.id)}>
                {t('recall.pending')} {i + 1} →
              </Button>
            ))}
          {(error || proposals.error) && (
            <p role="alert">
              {t('recall.failed')}{' '}
              <Button size="xs" variant="link" onClick={invalidateMemories}>
                {t('woo.retry')}
              </Button>
            </p>
          )}
          {!error && !data && <p className="p-4 text-muted-foreground">{t('common.loading')}</p>}
          {data?.items.length === 0 && (
            <p className="py-10 text-center text-muted-foreground">
              {query.trim() ? t('woo.noResults') : t('recall.empty')}
            </p>
          )}
          {data?.items.map((item) =>
            'shared' in item ? null : (
              <button
                key={item.id}
                onClick={() => select(item.id)}
                className="block w-full cursor-pointer space-y-1 rounded-lg p-2.5 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex items-center gap-1 font-medium">
                  {item.pinned && <Pin className="size-3 shrink-0" />}
                  <span className="truncate">
                    {review && item.source === 'manual' ? t('recall.imported') : item.title}
                  </span>
                </span>
                <span className="line-clamp-3 whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
                  {item.content}
                </span>
                {item.expiresAt !== null && (
                  <span className="text-muted-foreground">
                    {t('recall.expiry')} · {new Date(item.expiresAt).toLocaleDateString()}
                  </span>
                )}
              </button>
            )
          )}
          <div className="flex justify-center gap-2">
            {offset > 0 && (
              <Button size="xs" variant="outline" onClick={() => page(offset - 15)}>
                ← {t('recall.prev')}
              </Button>
            )}
            {data?.nextOffset != null && (
              <Button size="xs" variant="outline" onClick={() => page(data.nextOffset!)}>
                {t('recall.next')} →
              </Button>
            )}
          </div>
        </div>
      )}
      {create && <MemoryEditor close={() => add(false)} />}
    </div>
  )
}
