import { FileCode2, FileDiff, FileText, Send } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AgentDot, TeamScene, WorkspaceOverviewScene } from './WelcomeCollaborationScenes'
import type { WelcomePage } from './screen-snap-guide-support'
import { ScreenSnapGuideScene } from './ScreenSnapGuideScene'
import './welcome-scene.css'

function RelayScene() {
  const { t } = useTranslation()
  const dev = t('welcomeScene.developer')
  const tester = t('welcomeScene.tester')
  return (
    <div className="flex w-full max-w-[34rem] flex-col gap-3">
      <div className="welcome-beat rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-foreground">
            <span className="font-medium text-brand-text">@{dev}</span>
            <span>{t('welcomeScene.trace')}</span>
            <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-brand-text">
              <FileCode2 className="size-3" />
              auth.ts
            </span>
          </div>
          <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Send className="size-3" />
          </span>
        </div>
      </div>
      <div className="welcome-beat flex items-start gap-2 text-xs">
        <AgentDot label={dev} accent="brand" />
        <div className="min-w-0 space-y-1.5">
          <div className="font-medium text-foreground">{dev}</div>
          <p className="text-foreground">
            <span className="font-semibold text-brand-text">@{tester}</span>{' '}
            {t('welcomeScene.handoffSummary')}
          </p>
          <div className="inline-flex items-center gap-1 font-mono text-[11px] text-brand-text underline decoration-current/50 underline-offset-2">
            <FileText className="size-3" />
            src/auth.ts
          </div>
        </div>
      </div>
    </div>
  )
}

function FilesSplitScene() {
  const { t } = useTranslation()
  const tester = t('welcomeScene.tester')
  return (
    <div className="grid h-full w-full max-w-[38rem] grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] overflow-hidden rounded-lg border border-border bg-background shadow-sm">
      <div className="flex flex-col justify-center gap-2 p-3.5 text-xs">
        <div className="welcome-beat flex items-start gap-2">
          <AgentDot label={tester} accent="ready" />
          <div className="min-w-0 space-y-1">
            <div className="font-medium text-foreground">{tester}</div>
            <p className="leading-relaxed text-muted-foreground">
              {t('welcomeScene.filesReply')}{' '}
              <span className="font-mono text-[11px] text-brand-text underline decoration-current/50 underline-offset-2">
                login-checklist.md
              </span>
            </p>
          </div>
        </div>
      </div>
      <div className="welcome-beat flex flex-col border-l border-border bg-card">
        <div className="flex items-center gap-1 border-b border-border bg-background px-2 py-1.5 text-[11px]">
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 font-medium text-foreground">
            <FileText className="size-3 text-brand-text" />
            login-checklist.md
          </span>
          <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-muted-foreground">
            <FileDiff className="size-3" />
            {t('welcomeScene.changesTab')}
          </span>
        </div>
        <div className="space-y-1.5 p-3 font-mono text-[11px] leading-relaxed">
          <div className="font-sans text-xs font-semibold text-foreground">
            # {t('welcomeScene.checklist')}
          </div>
          <div className="text-muted-foreground">- [x] {t('welcomeScene.valid')}</div>
          <div className="text-muted-foreground">- [x] {t('welcomeScene.expired')}</div>
        </div>
      </div>
    </div>
  )
}

export function WelcomeScene({ page, shortcut }: { page: WelcomePage; shortcut: string }) {
  if (page === 'screenSnap') return <ScreenSnapGuideScene shortcut={shortcut} />
  return (
    <div
      aria-hidden="true"
      className="welcome-scene flex h-full items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/55 p-4"
    >
      {page === 'workspace' && <WorkspaceOverviewScene />}
      {page === 'team' && <TeamScene />}
      {page === 'relay' && <RelayScene />}
      {page === 'files' && <FilesSplitScene />}
    </div>
  )
}
