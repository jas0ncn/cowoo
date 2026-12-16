import {
  isThreadArchived,
  type Agent,
  type ScreenSnapReplyStatus,
  type ScreenSnapTarget
} from '@cowoo/shared'
import { Check, ChevronDown, MessageSquare } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { listenForPickerDismissal } from './screen-snap-picker-dismissal'
import { ScreenSnapStatusAvatar } from './ScreenSnapStatusAvatar'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import type { useScreenSnapThread } from './use-screen-snap-thread'

function targetLabel(label: string, project?: string): ReactNode {
  return (
    <span className="flex min-w-0 grow items-baseline gap-1 text-left">
      <span className="truncate">{label}</span>
      {project && (
        <span className="max-w-[36%] truncate text-xs text-muted-foreground">· {project}</span>
      )}
    </span>
  )
}

export function ScreenSnapAgentPicker({
  session,
  centered,
  status,
  open,
  onOpen
}: {
  session: Pick<
    ReturnType<typeof useScreenSnapThread>,
    'target' | 'resolved' | 'roster' | 'selectTarget' | 'loading'
  >
  centered?: boolean
  status?: ScreenSnapReplyStatus
  open: boolean
  onOpen(open: boolean): void
}) {
  const { t } = useTranslation()
  const { target, resolved, roster } = session
  const group = target?.kind === 'thread'
  const label = group ? resolved?.thread?.title : resolved?.agent.name
  const projectName = resolved?.project.name
  const title = [label, projectName].filter(Boolean).join(' · ')
  const picker = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const dismiss = useEffectEvent(() => onOpen(false))
  useEffect(() => {
    if (!open || !picker.current) return
    const selected = menu.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
    const button = selected ?? menu.current?.querySelector('button')
    button?.focus({ preventScroll: true })
    button?.scrollIntoView({ block: 'nearest' })
    return listenForPickerDismissal(picker.current, dismiss)
  }, [open])
  function option(next: ScreenSnapTarget, agent: Agent, name: string, project: string) {
    const selected =
      target?.projectId === next.projectId &&
      (next.kind === 'agent'
        ? target.kind === 'agent' && target.agentId === next.agentId
        : target.kind === 'thread' && target.threadId === next.threadId)
    return (
      <Button
        key={next.kind === 'agent' ? next.projectId + next.agentId : next.threadId}
        variant="ghost"
        size="sm"
        aria-pressed={selected}
        title={`${name} · ${project}`}
        className="w-full justify-start aria-pressed:bg-brand/10 aria-pressed:text-brand-text"
        onClick={() => {
          session.selectTarget(next)
          onOpen(false)
        }}
      >
        <ScreenSnapStatusAvatar agent={agent} className="size-5" />
        {next.kind === 'thread' && <MessageSquare className="size-3 text-muted-foreground" />}
        {targetLabel(name, project)}
        {selected && <Check className="ml-auto size-3.5" />}
      </Button>
    )
  }
  const direct = roster.flatMap(({ project, agents }) =>
    agents.filter(({ archivedAt }) => archivedAt == null).map((item) => ({ project, item }))
  )
  const groups = roster.flatMap(({ project, agents, threads }) => {
    const active = agents.filter(({ archivedAt }) => archivedAt == null)
    const manager = active.find(({ id }) => id === project.managerAgentId) ?? active[0]
    if (!manager) return []
    return threads
      .filter((thread) => !thread.directAgentId && !isThreadArchived(thread))
      .map((thread) => ({ project, manager, thread }))
  })
  return (
    <div
      ref={picker}
      className={cn(
        'titlebar-no-drag relative min-w-0',
        centered ? 'w-full max-w-[300px]' : 'max-w-[min(50%,180px)] shrink-0'
      )}
    >
      <Button
        variant={centered ? 'secondary' : 'ghost'}
        size="sm"
        className={cn(
          'max-w-full gap-1',
          group && !centered && 'px-1.5',
          centered && 'w-full min-w-[min(100%,228px)] justify-between rounded-full'
        )}
        disabled={session.loading}
        aria-expanded={open}
        title={title}
        aria-label={[t('screenSnap.target'), title].filter(Boolean).join(' · ')}
        onClick={() => onOpen(!open)}
      >
        <ScreenSnapStatusAvatar agent={resolved?.agent} status={status} className="size-5" />
        {group && <MessageSquare className="size-3 text-muted-foreground" />}
        {targetLabel(label ?? t('screenSnap.target'), centered ? projectName : undefined)}
        <ChevronDown className="size-3 shrink-0" />
      </Button>
      {open && (
        <div
          ref={menu}
          className={cn(
            'absolute top-full z-20 mt-1 max-h-64 w-max min-w-[228px] max-w-[300px] space-y-1 overflow-auto rounded-xl border border-border bg-popover p-2 shadow-floating',
            centered ? 'left-1/2 -translate-x-1/2' : 'left-0'
          )}
          aria-label={t('screenSnap.target')}
        >
          <div className="px-2 py-1 text-xs font-semibold text-muted-foreground">
            {t('screenSnap.directChats')}
          </div>
          {direct.map(({ project, item }) =>
            option(
              { kind: 'agent', agentId: item.id, projectId: project.id },
              item,
              item.name,
              project.name
            )
          )}
          {groups.length > 0 && (
            <div className="px-2 py-1 text-xs font-semibold text-muted-foreground">
              {t('screenSnap.groupThreads')}
            </div>
          )}
          {groups.map(({ project, manager, thread }) =>
            option(
              { kind: 'thread', threadId: thread.id, projectId: project.id, agentId: manager.id },
              manager,
              thread.title,
              project.name
            )
          )}
        </div>
      )}
    </div>
  )
}
