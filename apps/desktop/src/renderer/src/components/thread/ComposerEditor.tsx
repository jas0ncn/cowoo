import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { Annotation, Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap, placeholder } from '@codemirror/view'
import type { Agent } from '@cowoo/shared'
import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useLatestCallback } from '@/lib/use-latest-callback'
import { composerMarkdown } from './composer-markdown'
import { composerDecorations } from './composer-decorations'
import { wordSelectionClick, wordSelectionKeymap } from './composer-word-selection'

const syncDraft = Annotation.define<boolean>()

interface Props {
  editor: RefObject<EditorView | null>
  text: string
  agents: readonly Agent[]
  projectId?: string
  threadId: string
  hint: string
  disabled: boolean
  onChange(text: string, caret: number): void
  onCaret(position: number, text: string): void
}

export function ComposerEditor({
  editor,
  text,
  agents,
  projectId,
  threadId,
  hint,
  disabled,
  onChange,
  onCaret
}: Props) {
  const host = useRef<HTMLDivElement>(null)
  const config = useRef(new Compartment())
  const change = useLatestCallback(onChange),
    select = useLatestCallback(onCaret)
  const initial = useRef(text)
  useLayoutEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: initial.current,
        selection: { anchor: initial.current.length },
        extensions: [
          config.current.of([]),
          EditorView.lineWrapping,
          history(),
          composerMarkdown,
          wordSelectionClick,
          keymap.of([...wordSelectionKeymap, ...historyKeymap, ...defaultKeymap]),
          EditorView.updateListener.of((u) => {
            const nextText = u.state.doc.toString()
            const head = u.state.selection.main.head
            if (u.docChanged && !u.transactions.some((tx) => tx.annotation(syncDraft))) {
              change(nextText, head)
              return
            }
            if (u.docChanged || u.selectionSet) select(head, nextText)
          }),
          EditorView.theme({
            '&.cm-focused': { outline: 'none' },
            '.cm-scroller': {
              fontFamily: 'inherit',
              lineHeight: 'inherit',
              maxHeight: '240px',
              overflow: 'auto'
            },
            '.cm-content': { minHeight: '48px', padding: '2px 0', caretColor: 'currentColor' },
            '.cm-line': { padding: '0 4px' },
            '.cm-placeholder': { color: 'var(--muted-foreground)' }
          })
        ]
      })
    })
    editor.current = view
    return () => {
      editor.current = null
      view.destroy()
    }
  }, [editor, change, select])
  useLayoutEffect(() => {
    editor.current?.dispatch({
      effects: config.current.reconfigure([
        ...(projectId !== undefined
          ? [composerDecorations(agents, { projectId, threadId: threadId || null })]
          : []),
        EditorView.editable.of(!disabled),
        EditorState.readOnly.of(disabled),
        placeholder(hint),
        EditorView.contentAttributes.of({
          role: 'textbox',
          'aria-label': hint,
          'aria-multiline': 'true',
          'aria-disabled': String(disabled)
        })
      ])
    })
  }, [editor, agents, projectId, threadId, disabled, hint])
  useLayoutEffect(() => {
    const view = editor.current
    if (view && view.state.doc.toString() !== text)
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text },
        selection: { anchor: text.length },
        annotations: syncDraft.of(true)
      })
  }, [text, editor])
  return <div ref={host} className="chat-content min-w-0 text-sm leading-relaxed text-foreground" />
}
