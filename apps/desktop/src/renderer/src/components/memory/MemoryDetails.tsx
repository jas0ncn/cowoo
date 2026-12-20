import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type MemoryAudienceSummary,
  type MemoryExplanation,
  type MemoryProposal,
  type MemoryRecord,
  type MemoryTarget
} from '@cowoo/shared'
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
import { memoryBase, useMemoryQuery, useMemoryAction, invalidateMemories } from './memory-client'
import { MemoryEditor } from './MemoryEditor'

export function MemoryDetails({
  base,
  id,
  back,
  proposals
}: {
  base: string
  id: string
  back: () => void
  proposals: MemoryProposal[]
}) {
  const { t } = useTranslation()
  const { data: item, error: missing } = useMemoryQuery<MemoryRecord | null>(
    base + '/' + id + '/entry'
  )
  const { data: scope, error: scopeError } = useMemoryQuery<MemoryAudienceSummary>(
    base + '/' + id + '/audience'
  )
  const owner = base === memoryBase()
  const path = '/api/memories/' + id
  const evidence = useMemoryQuery<MemoryExplanation>(owner ? path + '/evidence' : null)
  const projects = useWorkspaceStore((s) => s.projects)
  const [edit, setEdit] = useState<MemoryRecord>()
  const [forget, setForget] = useState<number>()
  const [project, choose] = useState('')
  const { busy, error, run } = useMemoryAction()
  const label = (target: MemoryTarget) =>
    target.audience === 'global'
      ? t('recall.global')
      : (projects.find((p) => p.id === target.projectId)?.name ?? target.projectId)
  const rev = { id, revision: item?.revision }
  const active = item?.status === 'active'
  const target: MemoryTarget =
    project === '*' ? { audience: 'global' } : { audience: 'project', projectId: project }
  const failed =
    error || (missing || scopeError || evidence.error || item === null ? 'changed' : '')
  return (
    <div className="min-h-0 space-y-3 overflow-y-auto p-3 text-xs [overflow-wrap:anywhere]">
      <Button variant="ghost" size="xs" onClick={back}>
        ← {t('agent.tabMemory')}
      </Button>
      {failed && (
        <div role="alert" className="text-destructive">
          {t('recall.' + failed)}{' '}
          <Button variant="link" size="xs" onClick={invalidateMemories}>
            {t('woo.retry')}
          </Button>
        </div>
      )}
      {item && (
        <>
          <h3 className="font-semibold">
            {item.status === 'candidate' && item.source === 'manual'
              ? t('recall.imported')
              : item.title}
          </h3>
          <p className="whitespace-pre-wrap text-sm leading-relaxed">{item.content}</p>
          {item.expiresAt !== null && (
            <p>
              {t('recall.expiry')} · {new Date(item.expiresAt).toLocaleDateString()}
            </p>
          )}
          <fieldset disabled={busy} className="flex flex-wrap gap-1">
            {item.status === 'candidate' ? (
              (['confirm', 'dismiss'] as const).map((action) => (
                <Button
                  key={action}
                  size="xs"
                  variant={action === 'confirm' ? 'default' : 'outline'}
                  onClick={() => void run(path + '/' + action, rev, back)}
                >
                  {t('recall.' + action)}
                </Button>
              ))
            ) : (
              <>
                {owner && active && (
                  <Button size="xs" variant="outline" onClick={() => setEdit(item)}>
                    {t('recall.edit')}
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => void run(base + (active ? '/archive' : '/restore'), rev, back)}
                >
                  {t(active ? 'recall.archive' : 'recall.restore')}
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setForget(item.revision)}>
                  {t('recall.forget')}
                </Button>
                {forget === item.revision && (
                  <div className="w-full space-y-2 rounded-md bg-muted p-3">
                    <p>{t('recall.permanent')}</p>
                    <Button
                      size="xs"
                      variant="destructive"
                      onClick={() => void run((owner ? path : base) + '/forget', rev, back)}
                    >
                      {t('recall.forget')}
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setForget(undefined)}>
                      {t('common.cancel')}
                    </Button>
                  </div>
                )}
              </>
            )}
          </fieldset>
          {active && scope && (
            <fieldset disabled={busy} className="space-y-2 border-t border-border pt-3">
              <p className="font-medium">
                {t('recall.audience')} ·{' '}
                {scope.global
                  ? t('recall.global')
                  : scope.projects
                      .map((projectId) => label({ audience: 'project', projectId }))
                      .join(', ') || t('recall.private')}
              </p>
              {scope.targets.map((g) => (
                <div key={JSON.stringify(g)} className="flex items-center justify-between gap-2">
                  <span>{label(g)}</span>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => void run(base + '/unshare', { ...rev, target: g })}
                  >
                    {t('recall.revoke')}
                  </Button>
                </div>
              ))}
              {scope.global && <p className="text-muted-foreground">{t('recall.overlap')}</p>}
              {proposals
                .filter(
                  (p) => p.id === id && p.revision === item.revision && p.expiresAt > Date.now()
                )
                .map((p) => (
                  <div key={p.proposalId} className="space-y-2 rounded-md bg-muted p-3">
                    <p>
                      {t('recall.pending')} · {label(p.target)}
                    </p>
                    {[true, false].map((approve) => (
                      <Button
                        key={String(approve)}
                        size="xs"
                        variant={approve ? 'default' : 'ghost'}
                        onClick={() =>
                          void run(base + '/approve', {
                            ...rev,
                            proposalId: p.proposalId,
                            target: p.target,
                            approve
                          })
                        }
                      >
                        {t(approve ? 'recall.confirm' : 'recall.dismiss')}
                      </Button>
                    ))}
                  </div>
                ))}
              <Select value={project} onValueChange={choose}>
                <SelectTrigger className="w-full text-xs">
                  <SelectValue placeholder={t('recall.audience')} />
                </SelectTrigger>
                <SelectContent>
                  {projects
                    .filter((p) => !item.projectId || item.projectId === p.id)
                    .map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name}
                      </SelectItem>
                    ))}
                  {!item.projectId && <SelectItem value="*">{t('recall.global')}</SelectItem>}
                </SelectContent>
              </Select>
              <Button
                size="xs"
                variant="outline"
                disabled={!project || busy}
                onClick={() => void run(base + '/share', { ...rev, target }, () => choose(''))}
              >
                {t('recall.propose')}
              </Button>
            </fieldset>
          )}
          <EvidenceLinks entries={evidence.data?.evidence ?? []} />
        </>
      )}
      {edit && <MemoryEditor entry={edit} close={() => setEdit(undefined)} />}
    </div>
  )
}
