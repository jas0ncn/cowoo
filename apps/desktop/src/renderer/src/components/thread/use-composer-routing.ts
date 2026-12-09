import type { EditorView } from '@codemirror/view'
import type { Agent } from '@cowoo/shared'
import { messageAgentMentions } from '@cowoo/shared'
import { useComposerPicker } from './use-composer-picker'

interface ComposerRoutingParams {
  readonly agents: readonly Agent[]
  readonly draft: string
  readonly directAgent?: Agent
  readonly defaultAgent: Agent | undefined
  readonly editor: React.RefObject<EditorView | null>
  readonly projectId: string
  readonly threadId: string
}

export function useComposerRouting({
  agents,
  draft,
  directAgent,
  defaultAgent,
  editor,
  projectId,
  threadId
}: ComposerRoutingParams) {
  const picker = useComposerPicker({ editor, agents, directAgent, projectId, threadId, draft })
  const first = messageAgentMentions(
    draft,
    agents.map(({ name }) => name)
  )[0]
  const activeTarget =
    directAgent ??
    (first
      ? agents.find((agent) => agent.name.toLowerCase() === first.name.toLowerCase())
      : defaultAgent)

  return {
    picker,
    activeTarget,
    hasMention: Boolean(first),
    recipients: activeTarget ? [activeTarget] : []
  }
}
