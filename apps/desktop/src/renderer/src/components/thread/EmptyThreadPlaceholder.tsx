import { CHIEF_THREAD_ID, type Agent } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import {
  composerDraftKey,
  readEditedComposerDraft,
  writeComposerDraft
} from '@/state/composer-drafts'
import cowooLogo from '@/assets/cowoo-logo.webp'
import { AgentContactPopover } from './AgentContactPopover'
import { insertAgentMention } from './composer-mention-parser'

export function DirectChatEmptyPlaceholder({ agent }: { readonly agent: Agent }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col items-center gap-2 py-16">
      <AgentContactPopover agent={agent}>
        <button type="button" aria-label={agent.name}>
          <AgentAvatar agent={agent} className="size-20" />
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
    if (!projectId) return
    const key = composerDraftKey(projectId, threadId ?? '')
    const current = readEditedComposerDraft(key) ?? ''
    const end = current.length
    const { nextText } = insertAgentMention(current, agentName, { start: end, end })
    writeComposerDraft(key, nextText)
  }

  if (threadId === CHIEF_THREAD_ID) {
    return (
      <p className="py-20 text-center text-sm text-muted-foreground">
        {t('chief.emptyConversation', 'What would you like Chief to help with?')}
      </p>
    )
  }

  return (
    <div className="flex flex-col items-center gap-6 py-32 text-center">
      <img src={cowooLogo} width="150" alt="Cowoo" />
      <div className="space-y-2">
        <h1 className="text-lg font-bold tracking-tight text-foreground">{heading}</h1>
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
              <AgentAvatar agent={agent} className="size-6" />
              <span className="font-medium text-foreground">@{agent.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
