import type { Agent } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/sidebar/AgentAvatar'
import {
  composerDraftKey,
  readEditedComposerDraft,
  writeComposerDraft
} from '@/state/composer-drafts'
import cowooLogo from '../../../../../resources/icons/cowoo-mac.png'
import { AgentContactPopover } from './AgentContactPopover'
import { insertAgentMention } from './composer-mention-parser'

export function DirectChatEmptyPlaceholder({ agent }: { readonly agent: Agent }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col items-center gap-2 py-16">
      <AgentContactPopover agent={agent}>
        <button type="button" aria-label={agent.name}>
          <AgentAvatar agent={agent} size="lg" />
        </button>
      </AgentContactPopover>
      <h2 className="font-semibold">{agent.name}</h2>
      <span className="text-sm text-muted-foreground">{t('agent.directChat')}</span>
    </div>
  )
}

export function EmptyThreadPlaceholder({
  projectId,
  threadId,
  heading,
  agents,
  readOnly = false
}: {
  readonly projectId: string | null
  readonly threadId: string | null
  readonly heading: string
  readonly agents: readonly Agent[]
  readonly readOnly?: boolean
}) {
  const { t } = useTranslation()
  const activeAgents = agents.filter((agent) => agent.archivedAt == null)

  const handleAppendMention = (agentName: string) => {
    if (!projectId || !threadId) return
    const key = composerDraftKey(projectId, threadId)
    const current = readEditedComposerDraft(key) ?? ''
    const end = current.length
    const { nextText } = insertAgentMention(current, agentName, { start: end, end })
    writeComposerDraft(key, nextText)
  }

  return (
    <div className="flex flex-col items-center gap-3 py-16 text-center">
      <img src={cowooLogo} width="52" height="52" alt="Cowoo" className="rounded-xl" />
      <div className="space-y-1">
        <h1 className="text-lg font-semibold tracking-tight text-foreground">{heading}</h1>
        <p className="text-sm text-muted-foreground">
          {t(
            'workspace.emptyThreadHint',
            'Mention an @agent to start collaborating, or reference files and browser tabs with @.'
          )}
        </p>
      </div>
      {!readOnly && activeAgents.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
          {activeAgents.map((agent) => (
            <button
              key={agent.id}
              type="button"
              onClick={() => handleAppendMention(agent.name)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border/70 bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground transition hover:border-border hover:bg-muted/80"
            >
              <AgentAvatar agent={agent} size="sm" className="size-5 text-[10px]" />
              <span className="font-medium text-foreground">@{agent.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
