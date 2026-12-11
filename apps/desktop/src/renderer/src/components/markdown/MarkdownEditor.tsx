import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { Annotation, Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap, placeholder as placeholderExtension } from '@codemirror/view'
import { useLayoutEffect, useRef } from 'react'
import { cn } from '@/lib/class-names'
import { useLatestCallback } from '@/lib/use-latest-callback'
import { markdownEditorTheme } from './markdown-editor-theme'
import { markdownDecorations } from './markdown-live-decorations'

const externalSync = Annotation.define<boolean>()

interface MarkdownEditorProps {
  readonly value: string
  onChange(value: string): void
  readonly ariaLabel: string
  readonly placeholder?: string
  readonly readOnly?: boolean
  readonly className?: string
}

export function MarkdownEditor({
  value,
  onChange,
  ariaLabel,
  placeholder = '',
  readOnly = false,
  className
}: MarkdownEditorProps) {
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<EditorView | null>(null)
  const configuration = useRef(new Compartment())
  const change = useLatestCallback(onChange)
  const initial = useRef(value)

  useLayoutEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: initial.current,
        extensions: [
          configuration.current.of([]),
          EditorView.lineWrapping,
          history(),
          markdown({ base: markdownLanguage }),
          markdownDecorations,
          markdownEditorTheme,
          keymap.of([...historyKeymap, ...defaultKeymap]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !update.transactions.some((tx) => tx.annotation(externalSync)))
              change(update.state.doc.toString())
          })
        ]
      })
    })
    editor.current = view
    return () => {
      editor.current = null
      view.destroy()
    }
  }, [change])

  useLayoutEffect(() => {
    editor.current?.dispatch({
      effects: configuration.current.reconfigure([
        EditorView.editable.of(!readOnly),
        EditorState.readOnly.of(readOnly),
        placeholderExtension(placeholder),
        EditorView.contentAttributes.of({
          role: 'textbox',
          'aria-label': ariaLabel,
          'aria-multiline': 'true',
          'aria-readonly': String(readOnly)
        })
      ])
    })
  }, [ariaLabel, placeholder, readOnly])

  useLayoutEffect(() => {
    const view = editor.current
    if (!view || view.state.doc.toString() === value) return
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      annotations: externalSync.of(true)
    })
  }, [value])

  return <div ref={host} className={cn('min-h-0 overflow-hidden', className)} />
}
