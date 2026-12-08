import type { EditorView } from '@codemirror/view'
import { MAX_SESSION_MENTIONS_PER_MESSAGE } from '@cowoo/shared'
import { useCallback, useEffect, useState, type DragEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useLatestCallback } from '@/lib/use-latest-callback'
import {
  clearSessionDragData,
  hasSessionDragData,
  readSessionDragData,
  subscribeSessionDropTarget,
  type SessionDragPayload
} from '@/state/session-drag-data'
import { buildSessionDropInsertion } from './composer-session-drop'

export { buildSessionDropInsertion, countSessionMentionsInDraft } from './composer-session-drop'

export function useComposerSessionDrop(params: {
  readonly editor: React.RefObject<EditorView | null>
  readonly draft: string
  readonly threadId: string
  readonly disabled: boolean
  readonly onPasteCapture?: (event: React.ClipboardEvent<HTMLDivElement>) => void
  readonly onChange: (nextText: string) => void
  readonly onNotice: (message: string) => void
}) {
  const { t } = useTranslation()
  const { editor, draft, threadId, disabled, onPasteCapture, onChange, onNotice } = params
  const [sessionDragOver, setSessionDragOver] = useState(false)

  const insertPayload = useLatestCallback((payload: SessionDragPayload) => {
    if (disabled) return
    const view = editor.current
    const currentDraft = view ? view.state.doc.toString() : draft
    const caret = view ? view.state.selection.main.head : currentDraft.length
    const result = buildSessionDropInsertion({
      draft: currentDraft,
      caret,
      threadId,
      payload
    })

    if (!result.ok) {
      if (result.reason === 'limit') {
        onNotice(
          t(
            'externalSessions.maxMentionsLimit',
            'You can reference up to {{count}} sessions per message.',
            { count: MAX_SESSION_MENTIONS_PER_MESSAGE }
          )
        )
      } else if (result.reason === 'self') {
        onNotice(
          t('externalSessions.cannotReferenceSelf', 'Cannot reference the active thread itself.')
        )
      }
      return
    }

    onNotice('')
    if (view) {
      const insertLen = result.nextText.length - currentDraft.length
      view.dispatch({
        changes: {
          from: caret,
          to: caret,
          insert: result.nextText.slice(caret, caret + insertLen)
        },
        selection: { anchor: result.nextCaret }
      })
      view.focus()
    } else {
      onChange(result.nextText)
    }
  })

  useEffect(() => {
    return subscribeSessionDropTarget({
      onHoverChange: (over) => setSessionDragOver(!disabled && over),
      onDrop: (payload) => insertPayload(payload)
    })
  }, [disabled, insertPayload])

  const onDragOverCapture = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!disabled && hasSessionDragData(event.dataTransfer)) {
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'copy'
        setSessionDragOver(true)
      }
    },
    [disabled]
  )

  const onDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setSessionDragOver(false)
    }
  }, [])

  const onDropCapture = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!hasSessionDragData(event.dataTransfer)) return
      event.preventDefault()
      event.stopPropagation()
      setSessionDragOver(false)
      const payload = readSessionDragData(event.dataTransfer)
      clearSessionDragData()
      if (payload) insertPayload(payload)
    },
    [insertPayload]
  )

  return {
    sessionDragOver,
    containerHandlers: {
      'data-cowoo-session-drop-zone': 'true',
      onPasteCapture,
      onDragOverCapture,
      onDragLeave,
      onDropCapture
    }
  }
}
