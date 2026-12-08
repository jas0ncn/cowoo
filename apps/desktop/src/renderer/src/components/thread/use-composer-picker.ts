import type { EditorView } from '@codemirror/view'
import type { Agent } from '@cowoo/shared'
import { EMPTY_AGENTS } from '@/state/workspace-store'
import { useComposerMentionPicker } from './use-composer-mention-picker'

interface ComposerPickerParams {
  readonly editor: React.RefObject<EditorView | null>
  readonly agents: readonly Agent[]
  readonly directAgent?: Agent
  readonly projectId: string
  readonly threadId: string
  readonly draft: string
  onSelectAgent(agentId: string): void
}

/** Wraps the `@` picker so direct chats never offer agent mentions. */
export function useComposerPicker(params: ComposerPickerParams) {
  const mentionAgents = params.directAgent ? EMPTY_AGENTS : params.agents
  return useComposerMentionPicker({
    editor: params.editor,
    agents: params.agents,
    mentionAgents,
    projectId: params.projectId,
    threadId: params.threadId,
    draft: params.draft,
    onSelectAgent: params.onSelectAgent
  })
}
