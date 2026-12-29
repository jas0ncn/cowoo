import {
  displayWorkspacePath,
  mentionName,
  sessionSourceToGroup,
  type Agent,
  type SessionMentionItem,
  type WorkspaceMention
} from '@cowoo/shared'
import { Archive, Loader2 } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { BrowserWorkspace } from '@/components/files/use-workspace-file-request'
import { useSingleMountName } from '@/components/files/workspace-display-path'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import { Badge } from '@/components/ui/badge'
import { MentionIcon } from './ReferenceLabel'
import {
  formatRelativeSessionTime,
  SessionSourceIcon,
  sessionGroupLabel
} from './SessionSourceIcon'

export type MentionOption =
  | { kind: 'agent'; agent: Agent }
  | (Extract<WorkspaceMention, { kind: 'session' }> & { meta?: SessionMentionItem })
  | Exclude<WorkspaceMention, { kind: 'session' }>

function formatSessionOptionDetail(
  option: Extract<MentionOption, { kind: 'session' }>,
  referencedLabel: string
): string {
  const meta = option.meta
  if (!meta) return ''
  const parts: string[] = []
  if (meta.referencedInThread) parts.push(referencedLabel)
  parts.push(sessionGroupLabel(sessionSourceToGroup(meta.source)))
  if (meta.crossProject && meta.workspaceLabel) parts.push(meta.workspaceLabel)
  const rel = formatRelativeSessionTime(meta.updatedAt)
  if (rel) parts.push(rel)
  return parts.join(' · ')
}

export function MentionPickerPopover({
  workspace,
  options,
  activeIndex,
  sessionsPending,
  totalSessionsInProject = 0,
  hasMoreSessionsHint = false,
  hiddenArchivedCount = 0,
  onSelect,
  onHover
}: {
  workspace: BrowserWorkspace
  options: readonly MentionOption[]
  activeIndex: number
  sessionsPending: boolean
  totalSessionsInProject?: number
  hasMoreSessionsHint?: boolean
  hiddenArchivedCount?: number
  onSelect(option: MentionOption): void
  onHover(index: number): void
}) {
  const mount = useSingleMountName(workspace)
  const { t } = useTranslation()
  const list = useRef<HTMLDivElement>(null)
  const referencedLabel = t('externalSessions.referencedBadge', 'Referenced')
  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  const firstSessionIndex = options.findIndex((opt) => opt.kind === 'session')
  const lastSessionIndex = options.findLastIndex((opt) => opt.kind === 'session')

  return (
    <div
      ref={list}
      role="listbox"
      aria-label={t('workspace.mentionHeader')}
      className="absolute bottom-full left-0 z-30 mb-1.5 max-h-64 w-full overflow-y-auto overscroll-contain rounded-xl border border-border bg-popover p-1 text-[13px] text-popover-foreground shadow-floating"
    >
      {!options.length && sessionsPending && (
        <div role="status" className="p-2">
          <Loader2 className="size-4 animate-spin" />
        </div>
      )}
      {!options.length && !sessionsPending && hiddenArchivedCount === 0 && (
        <div className="px-2 py-1 text-muted-foreground">{t('workspace.noMentionMatches')}</div>
      )}
      {options.map((option, index) => {
        const name = option.kind === 'agent' ? option.agent.name : mentionName(option)
        const detail =
          option.kind === 'agent'
            ? option.agent.scopeSummary
            : option.kind === 'session'
              ? formatSessionOptionDetail(option, referencedLabel)
              : option.kind === 'skill'
                ? (option.description ?? '')
                : option.kind === 'browser'
                  ? option.path
                  : displayWorkspacePath(option.path, mount)
        const key =
          option.kind === 'agent'
            ? `agent:${option.agent.id}`
            : option.kind === 'browser'
              ? `browser:${option.tabId ?? option.path}`
              : `${option.kind}:${option.path}`
        const prevKind = index > 0 ? options[index - 1]?.kind : null
        const startsNewGroup = prevKind !== null && prevKind !== option.kind

        return (
          <div
            key={key}
            className={startsNewGroup ? 'mt-1 border-t border-border pt-1' : undefined}
          >
            {option.kind === 'session' && index === firstSessionIndex && (
              <div className="px-2 pt-0.5 pb-1 text-[11px] font-medium text-muted-foreground">
                {t('externalSessions.mentionGroupTitle', 'Sessions')}
              </div>
            )}
            <button
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              title={detail ? `${name} — ${detail}` : name}
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => onHover(index)}
              onClick={() => onSelect(option)}
              className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left aria-selected:bg-accent"
            >
              <span className="grid size-6 shrink-0 place-items-center text-muted-foreground">
                {option.kind === 'agent' ? (
                  <AgentAvatar agent={option.agent} className="size-6" />
                ) : option.kind === 'session' && option.meta?.archived ? (
                  <Archive className="size-3.5 text-muted-foreground" aria-hidden="true" />
                ) : option.kind === 'session' ? (
                  <SessionSourceIcon
                    source={option.source ?? option.meta?.source ?? 'cowoo'}
                    className="size-3.5"
                  />
                ) : option.kind === 'browser' && option.faviconUrl ? (
                  <img src={option.faviconUrl} alt="" className="size-3.5 shrink-0 rounded-xs" />
                ) : (
                  <MentionIcon kind={option.kind} className="size-3.5" />
                )}
              </span>
              <span className="max-w-[62%] shrink-0 truncate font-semibold text-foreground">
                {name}
              </span>
              {option.kind === 'session' && option.meta?.archived && (
                <Badge variant="neutral" className="shrink-0">
                  {t('thread.archivedBadge', 'Archived')}
                </Badge>
              )}
              <span className="truncate text-xs text-muted-foreground">{detail}</span>
            </button>
            {index === lastSessionIndex && (hasMoreSessionsHint || hiddenArchivedCount > 0) && (
              <div className="space-y-0.5 px-2 py-1 text-[11px] text-muted-foreground">
                {hiddenArchivedCount > 0 && (
                  <div>
                    {t(
                      'externalSessions.archivedHiddenHint',
                      'Unreferenced archived sessions are hidden. Type a keyword to search all sessions…'
                    )}
                  </div>
                )}
                {hasMoreSessionsHint && hiddenArchivedCount === 0 && (
                  <div>
                    {t(
                      'externalSessions.typeToSearchMore',
                      'Type to search all {{count}} sessions…',
                      {
                        count: totalSessionsInProject
                      }
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )
      })}
      {lastSessionIndex < 0 && hiddenArchivedCount > 0 && (
        <div
          className={
            options.length > 0
              ? 'mt-1 border-t border-border px-2 pt-1.5 pb-1 text-[11px] text-muted-foreground'
              : 'px-2 py-1 text-[11px] text-muted-foreground'
          }
        >
          {t(
            'externalSessions.archivedHiddenHint',
            'Unreferenced archived sessions are hidden. Type a keyword to search all sessions…'
          )}
        </div>
      )}
    </div>
  )
}
