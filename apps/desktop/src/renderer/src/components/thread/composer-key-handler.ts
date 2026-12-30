import type { EditorView } from '@codemirror/view'
import { mentionToken, formatStructuredAgentMention } from '@cowoo/shared'
import type { KeyboardEvent, RefObject } from 'react'
import { useLatestCallback } from '@/lib/use-latest-callback'
import type { useComposerMentionPicker } from './use-composer-mention-picker'
import { insertMentionToken } from './composer-mention-parser'
import { handleMarkdownKey } from './composer-markdown-keys'
import type { MentionOption } from './MentionPickerPopover'

export function dispatchMentionSelection(params: {
  readonly view: EditorView | null
  readonly option: MentionOption
  readonly draft: string
  readonly range: { readonly start: number; readonly end: number }
}): void {
  const { view, option, draft, range } = params
  if (!view) return
  const selected =
    option.kind === 'agent' ? formatStructuredAgentMention(option.agent.name) : mentionToken(option)
  const { nextText, nextCaret } = insertMentionToken(draft, selected, range)
  view.dispatch({
    changes: { from: range.start, to: range.end, insert: nextText.slice(range.start, nextCaret) },
    selection: { anchor: nextCaret }
  })
  view.focus()
}

export interface ComposerKeyHandlerParams {
  readonly editor: EditorView | null
  readonly event: KeyboardEvent<HTMLDivElement>
  readonly pickerOpen: boolean
  readonly sessionsPending: boolean
  readonly options: readonly MentionOption[]
  readonly clampedIndex: number
  readonly activeMentionStart: number | null
  setActiveMentionIndex(updater: (idx: number) => number): void
  setDismissedAtStart(start: number | null): void
  onSelectMention(option: MentionOption): void
  onSubmit(): void
}

export function handleComposerKeyDown(params: ComposerKeyHandlerParams): void {
  const { event, pickerOpen, options, clampedIndex } = params
  if (event.nativeEvent.isComposing || event.keyCode === 229) return
  if (
    !pickerOpen &&
    params.editor &&
    handleMarkdownKey(params.editor, event.key, event.shiftKey, event.metaKey)
  ) {
    event.preventDefault()
    return
  }
  if (pickerOpen) {
    if (!options.length && params.sessionsPending && event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      return
    }
    if (options.length && event.key === 'ArrowDown') {
      event.preventDefault()
      params.setActiveMentionIndex((idx) => (idx + 1) % options.length)
      return
    }
    if (options.length && event.key === 'ArrowUp') {
      event.preventDefault()
      params.setActiveMentionIndex((idx) => (idx - 1 + options.length) % options.length)
      return
    }
    if (options.length && !event.shiftKey && (event.key === 'Enter' || event.key === 'Tab')) {
      event.preventDefault()
      const picked = options[clampedIndex]
      if (picked) params.onSelectMention(picked)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      if (params.activeMentionStart !== null) params.setDismissedAtStart(params.activeMentionStart)
      return
    }
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    params.onSubmit()
  }
}

export function useComposerKeyDown(
  editor: RefObject<EditorView | null>,
  picker: ReturnType<typeof useComposerMentionPicker>,
  onSubmit: () => void
) {
  return useLatestCallback((event: KeyboardEvent<HTMLDivElement>) => {
    handleComposerKeyDown({
      event,
      editor: editor.current,
      pickerOpen: picker.pickerOpen,
      sessionsPending: picker.sessionsPending,
      options: picker.options,
      clampedIndex: picker.clampedIndex,
      activeMentionStart: picker.activeMentionRange?.start ?? null,
      setActiveMentionIndex: picker.setActiveMentionIndex,
      setDismissedAtStart: picker.setDismissedAtStart,
      onSelectMention: picker.handleSelectMention,
      onSubmit
    })
    if (event.defaultPrevented) event.stopPropagation()
  })
}
