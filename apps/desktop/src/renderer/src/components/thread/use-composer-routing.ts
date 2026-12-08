import type { EditorView } from '@codemirror/view'
import type { Agent } from '@cowoo/shared'
import { useState } from 'react'
import { useComposerPicker } from './use-composer-picker'
import { useComposerRecipients } from './use-composer-recipients'
import { useComposerTarget } from './use-composer-target'

const noop = () => {}

interface ComposerRoutingParams {
  readonly mentionMode: boolean
  readonly draftKey: string
  readonly agents: readonly Agent[]
  readonly draft: string
  readonly directAgent?: Agent
  readonly defaultAgent: Agent | undefined
  readonly editor: React.RefObject<EditorView | null>
  readonly projectId: string
  readonly threadId: string
}

/**
 * Wires the `@` picker and the message recipients for both dispatch modes:
 * explicit assignee row (default) or legacy `@` quick dispatch.
 */
export function useComposerRouting({
  mentionMode,
  draftKey,
  agents,
  draft,
  directAgent,
  defaultAgent,
  editor,
  projectId,
  threadId
}: ComposerRoutingParams) {
  const [fallbackAgentId, setFallbackAgentId] = useState<string | null>(null)
  const picker = useComposerPicker({
    editor,
    agents,
    directAgent,
    projectId,
    threadId,
    draft,
    onSelectAgent: mentionMode ? setFallbackAgentId : noop
  })
  const legacy = useComposerTarget(
    agents,
    directAgent,
    draft,
    fallbackAgentId ?? defaultAgent?.id ?? null
  )
  const assignee = useComposerRecipients({ draftKey, agents, defaultAgent, directAgent })
  const recipients = mentionMode
    ? legacy.pickerAgents.length > 0
      ? legacy.pickerAgents
      : legacy.activeTarget
        ? [legacy.activeTarget]
        : []
    : assignee.recipients
  return {
    picker,
    recipients,
    activeTarget: recipients[0] ?? null,
    addRecipient: assignee.addRecipient,
    removeRecipient: assignee.removeRecipient
  }
}
