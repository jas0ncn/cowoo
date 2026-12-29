import type { EditorView } from '@codemirror/view'
import type { Agent } from '@cowoo/shared'
import { useRef, useState } from 'react'
import { useLatestCallback } from '@/lib/use-latest-callback'
import { dispatchMentionSelection } from './composer-key-handler'
import { detectActiveMentionQuery } from './composer-mention-parser'
import type { MentionOption } from './MentionPickerPopover'
import { useMentionOptions } from './use-mention-options'

type MentionRange = NonNullable<ReturnType<typeof detectActiveMentionQuery>>

interface MentionUiState {
  readonly range: MentionRange | null
  readonly dismissedAtStart: number | null
  readonly activeIndex: number
}

const INITIAL_MENTION_UI: MentionUiState = {
  range: null,
  dismissedAtStart: null,
  activeIndex: 0
}

export function useComposerMentionPicker({
  editor,
  agents,
  mentionAgents,
  projectId,
  threadId,
  draft
}: {
  editor: React.RefObject<EditorView | null>
  agents: readonly Agent[]
  mentionAgents: readonly Agent[]
  projectId: string | null
  threadId: string
  draft: string
}) {
  const caretRef = useRef(0)
  const [mentionUi, setMentionUi] = useState<MentionUiState>(INITIAL_MENTION_UI)

  const syncMentionQuery = useLatestCallback((text: string, pos: number, reset = false) => {
    caretRef.current = pos
    const nextRange = detectActiveMentionQuery(text, pos, agents)
    setMentionUi((prev) => {
      const sameRange =
        prev.range?.start === nextRange?.start &&
        prev.range?.end === nextRange?.end &&
        prev.range?.query === nextRange?.query
      if (sameRange && !reset) return prev
      return {
        range: nextRange,
        dismissedAtStart: reset ? null : prev.dismissedAtStart,
        activeIndex: reset ? 0 : prev.activeIndex
      }
    })
  })

  const activeMentionRange = mentionUi.range
  const isDismissed =
    activeMentionRange !== null && mentionUi.dismissedAtStart === activeMentionRange.start
  const pickerOpen = activeMentionRange !== null && !isDismissed

  const query = activeMentionRange?.query.toLowerCase() ?? ''
  const mentionState = useMentionOptions(mentionAgents, projectId, threadId, query, pickerOpen)
  const { options, totalSessionsInProject, hasMoreSessionsHint, hiddenArchivedCount } = mentionState
  const clampedIndex = Math.max(0, Math.min(mentionUi.activeIndex, options.length - 1))

  const handleSelectMention = useLatestCallback((option: MentionOption) => {
    const view = editor.current
    const liveDoc = view ? view.state.doc.toString() : draft
    const liveHead = view ? view.state.selection.main.head : caretRef.current
    const liveRange = detectActiveMentionQuery(liveDoc, liveHead, agents) ??
      activeMentionRange ?? { start: liveHead, end: liveHead }
    dispatchMentionSelection({
      view,
      option,
      draft: liveDoc,
      range: liveRange
    })
    setMentionUi(INITIAL_MENTION_UI)
  })

  const setActiveMentionIndex = useLatestCallback((updater: number | ((prev: number) => number)) =>
    setMentionUi((prev) => ({
      ...prev,
      activeIndex: typeof updater === 'function' ? updater(prev.activeIndex) : updater
    }))
  )

  const setDismissedAtStart = useLatestCallback((start: number | null) =>
    setMentionUi((prev) => ({ ...prev, dismissedAtStart: start }))
  )

  const resetMentionPicker = useLatestCallback(() => {
    caretRef.current = 0
    setMentionUi(INITIAL_MENTION_UI)
  })

  return {
    caretRef,
    activeMentionRange,
    sessionsPending: mentionState.sessionsPending,
    pickerOpen,
    options,
    totalSessionsInProject,
    hasMoreSessionsHint,
    hiddenArchivedCount,
    clampedIndex,
    syncMentionQuery,
    handleSelectMention,
    setActiveMentionIndex,
    setDismissedAtStart,
    resetMentionPicker
  }
}
