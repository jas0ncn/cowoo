import { Folder, GitBranch, MessageSquare } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { EngineLabel } from '@/components/agents/EngineLabel'

import { AgentAvatar } from '@/components/avatar/AgentAvatar'

const teamLooks = {
  brand: { shape: 'cube', tone: 0 },
  ready: { shape: 'dome', tone: 1 },
  working: { shape: 'prism', tone: 2 }
} as const

export function AgentDot({ label, accent }: { label: string; accent: keyof typeof teamLooks }) {
  return (
    <AgentAvatar
      agent={{ id: accent, name: label, scope: 'project' }}
      preview={teamLooks[accent]}
      className="size-6"
    />
  )
}

export function WorkspaceOverviewScene() {
  const { t } = useTranslation()
  const dev = t('welcomeScene.developer')
  const tester = t('welcomeScene.tester')
  const reviewer = t('welcomeScene.reviewer')
  return (
    <div className="grid h-full w-full max-w-[38rem] grid-cols-[9.5rem_minmax(0,1fr)] overflow-hidden rounded-lg border border-border bg-background shadow-sm">
      <div className="flex flex-col border-r border-border bg-sidebar p-2.5 text-[11px]">
        <div className="flex items-center gap-1.5 px-1.5 py-1 font-medium text-sidebar-foreground">
          <Folder className="size-3.5 text-brand-text" />
          <span className="truncate">cowoo-app</span>
        </div>
        <div className="mt-2 px-1.5 text-[10px] font-medium text-muted-foreground">
          {t('welcomeScene.threads')}
        </div>
        <div className="mt-1 flex items-center gap-1.5 rounded-md bg-brand-soft px-1.5 py-1 font-medium text-brand-text">
          <MessageSquare className="size-3 shrink-0" />
          <span className="truncate">{t('welcomeScene.thread')}</span>
        </div>
        <div className="mt-2.5 px-1.5 text-[10px] font-medium text-muted-foreground">
          {t('welcomeScene.agents')}
        </div>
        <div className="mt-1 space-y-1">
          {(
            [
              [dev, 'brand', 'bg-status-ready'],
              [tester, 'ready', 'bg-status-working'],
              [reviewer, 'working', 'bg-muted-foreground/40']
            ] as const
          ).map(([name, accent, status]) => (
            <div key={name} className="flex items-center justify-between px-1.5 py-0.5">
              <span className="flex items-center gap-1.5 truncate text-sidebar-foreground">
                <AgentDot label={name} accent={accent} />
                <span className="truncate">{name}</span>
              </span>
              <span className={`size-1.5 shrink-0 rounded-full ${status}`} />
            </div>
          ))}
        </div>
      </div>
      <div className="flex flex-col justify-center gap-2.5 p-3.5 text-[12px]">
        <div className="welcome-beat ml-auto max-w-[85%] rounded-2xl bg-muted px-3 py-1.5 text-foreground">
          <span className="font-medium text-brand-text">@{dev}</span> {t('welcomeScene.request')}
        </div>
        <div className="welcome-beat flex items-start gap-2">
          <AgentDot label={dev} accent="brand" />
          <div className="min-w-0">
            <div className="font-medium text-foreground">{dev}</div>
            <p className="text-muted-foreground">
              <span className="font-semibold text-brand-text">@{tester}</span>{' '}
              {t('welcomeScene.handoffSummary')}
            </p>
          </div>
        </div>
        <div className="welcome-beat flex items-start gap-2">
          <AgentDot label={tester} accent="ready" />
          <div className="min-w-0">
            <div className="font-medium text-foreground">{tester}</div>
            <p className="text-muted-foreground">{t('welcomeScene.testReply')}</p>
          </div>
        </div>
      </div>
    </div>
  )
}

export function TeamScene() {
  const { t } = useTranslation()
  const members = [
    {
      name: t('welcomeScene.developer'),
      role: t('welcomeScene.devRole'),
      engine: 'claude' as const,
      accent: 'brand' as const
    },
    {
      name: t('welcomeScene.tester'),
      role: t('welcomeScene.testRole'),
      engine: 'codex' as const,
      accent: 'ready' as const
    }
  ]
  return (
    <div className="flex w-full max-w-[34rem] flex-col gap-3 rounded-lg border border-border bg-card p-4 shadow-sm">
      <div className="welcome-beat flex flex-wrap items-center gap-2 border-b border-border pb-3 text-xs">
        <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/60 px-2 py-1 font-medium">
          <GitBranch className="size-3.5 text-status-ready" />
          web-app
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/60 px-2 py-1 font-medium">
          <GitBranch className="size-3.5 text-brand-text" />
          api-server
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {members.map((m) => (
          <div
            key={m.name}
            className="welcome-beat rounded-lg border border-border bg-background p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AgentDot label={m.name} accent={m.accent} />
                <span className="text-xs font-medium text-foreground">{m.name}</span>
              </div>
              <EngineLabel
                engine={m.engine}
                className="rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-medium text-brand-text"
              />
            </div>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{m.role}</p>
          </div>
        ))}
      </div>
    </div>
  )
}
