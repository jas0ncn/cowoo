import type { EditorView } from '@codemirror/view'
import { resolveThreadAgent, type Agent, type Thread } from '@cowoo/shared'
import { useMemo } from 'react'
import { findMentionedAgents } from './composer-mention-parser'
import { useComposerPicker } from './use-composer-picker'

interface ComposerRoutingParams {
  readonly agents: readonly Agent[]
  readonly draft: string
  readonly directAgent?: Agent
  readonly defaultAgent: Agent | undefined
  readonly editor: React.RefObject<EditorView | null>
  readonly projectId: string
  readonly threadId: string
  readonly thread?: Pick<Thread, 'agentOverrides'>
}

export function useComposerRouting({
  agents,
  draft,
  directAgent,
  defaultAgent,
  editor,
  projectId,
  threadId,
  thread
}: ComposerRoutingParams) {
  const picker = useComposerPicker({ editor, agents, directAgent, projectId, threadId, draft })
  const mentioned = directAgent ? [] : findMentionedAgents(draft, agents)
  const first = mentioned[0]
  const activeTarget = directAgent ?? first ?? defaultAgent
  const rawPickerAgents = directAgent
    ? [directAgent]
    : mentioned.length > 0
      ? mentioned
      : activeTarget
        ? [activeTarget]
        : []
  const recipients = useMemo(
    () => (activeTarget ? [resolveThreadAgent(activeTarget, thread)] : []),
    [activeTarget, thread]
  )
  const pickerAgents = useMemo(
    () => rawPickerAgents.map((agent) => resolveThreadAgent(agent, thread)),
    [rawPickerAgents, thread]
  )

  return {
    picker,
    activeTarget,
    hasMention: Boolean(first),
    recipients,
    pickerAgents
  }
}
