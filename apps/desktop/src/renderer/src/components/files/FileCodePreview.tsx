import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { Compartment, EditorState } from '@codemirror/state'
import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { highlightSelectionMatches } from '@codemirror/search'
import { EditorView, keymap, lineNumbers } from '@codemirror/view'
import { isThreadArchived, type ArtifactSelectionRef, type FilePreview } from '@cowoo/shared'
import { useEffect, useMemo, useRef, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { useWorkspaceStore } from '@/state/workspace-store'
import { codeHighlighting, editorTheme, linkedLineHighlight } from './code-editor-theme'
import {
  createGitBlameExtension,
  setGitBlameEffect,
  setGitBlameLabelsEffect,
  type GitBlameLabels
} from './git-blame-extension'
import { GitBlameHoverCard } from './GitBlameHoverCard'
import { useFileGitBlame } from './use-file-git-blame'
import { useGitBlameHover } from './use-git-blame-hover'
import { findExtension } from './code-find'
import type { FileFindHandle, FileFindQuery, FileFindResult } from './file-find'
import { useCodeFind } from './use-code-find'
import {
  applyCodeJumpSelection,
  CodeSelectionRefineAction
} from './studio/text/CodeSelectionRefineAction'
import { useCodeLineSelection } from './studio/text/use-code-line-selection'

export interface FileEditorSession {
  initial: string
  text: () => string
  change: () => void
  save: () => void
}

export default function FileCodePreview({
  projectId,
  threadId,
  file,
  displayName,
  blameRevision,
  line,
  lineRequest,
  focusSelection,
  focusSelectionSeq,
  session,
  readOnly = false,
  find
}: {
  projectId: string
  threadId?: string | null
  file: FilePreview
  displayName?: string
  blameRevision: string
  line?: number
  lineRequest?: number
  focusSelection?: ArtifactSelectionRef
  focusSelectionSeq?: number
  session: RefObject<FileEditorSession>
  readOnly?: boolean
  find?: {
    enabled: boolean
    query: FileFindQuery
    handleRef: RefObject<FileFindHandle | null>
    onResult(result: FileFindResult): void
  }
}) {
  const { t, i18n } = useTranslation()
  const archived = useWorkspaceStore((s) =>
    threadId
      ? isThreadArchived(s.threadsByProject[projectId]?.find((item) => item.id === threadId))
      : false
  )
  const containerRef = useRef<HTMLDivElement>(null)
  const parent = useRef<HTMLDivElement>(null)
  const editor = useRef<EditorView | null>(null)
  const hover = useGitBlameHover()
  const hoverRef = useRef(hover)
  hoverRef.current = hover
  const codeSel = useCodeLineSelection(editor, containerRef)
  const codeSelRef = useRef(codeSel)
  codeSelRef.current = codeSel

  const blameData = useFileGitBlame(projectId, threadId, file.path, blameRevision)
  const blameLabels = useMemo<GitBlameLabels>(
    () => ({
      you: t('files.blameYou', 'You'),
      uncommitted: t('files.blameUncommitted', 'Uncommitted changes'),
      justNow: t('files.blameJustNow', 'just now'),
      locale: i18n.resolvedLanguage ?? i18n.language ?? 'en'
    }),
    [t, i18n.resolvedLanguage, i18n.language]
  )
  const labelsRef = useRef(blameLabels)
  labelsRef.current = blameLabels

  useEffect(() => {
    if (!parent.current) return
    const language = new Compartment(),
      colors = new Compartment()
    const view = new EditorView({
      parent: parent.current,
      doc: session.current.initial,
      extensions: [
        ...(file.content.includes('\r\n') ? [EditorState.lineSeparator.of('\r\n')] : []),
        ...(readOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(false)] : []),
        history(),
        keymap.of([
          {
            key: 'Mod-s',
            run: () => {
              session.current.save()
              return true
            }
          },
          ...defaultKeymap,
          ...historyKeymap
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) session.current.change()
          if (update.selectionSet || update.docChanged) {
            hoverRef.current.resetOnCursorChange()
            codeSelRef.current.syncFromView(update.view)
          }
        }),
        EditorView.domEventHandlers({
          mousedown: (event) => {
            hoverRef.current.resetOnPointerDown({ x: event.clientX, y: event.clientY })
            return false
          },
          scroll: () => {
            hoverRef.current.dismissHover()
            return false
          }
        }),
        EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': file.path }),
        lineNumbers({
          domEventHandlers: {
            mousedown: (gutterView, lineBlock, event) =>
              codeSelRef.current.handleGutterMouseDown(
                event as MouseEvent,
                gutterView,
                lineBlock.from
              )
          }
        }),
        linkedLineHighlight,
        findExtension,
        highlightSelectionMatches({
          highlightWordAroundCursor: true,
          minSelectionLength: 2,
          maxMatches: 200
        }),
        createGitBlameExtension(labelsRef.current, {
          onPointerMove: (target, point) => hoverRef.current.handlePointerMove(target, point),
          onHoverLeave: () => hoverRef.current.scheduleHideHover()
        }),
        editorTheme,
        language.of([]),
        colors.of(codeHighlighting())
      ]
    })
    session.current.text = () => view.state.sliceDoc()
    editor.current = view
    const languageName = (displayName ?? file.path).split(/[\\/]/).pop() ?? ''
    const description = LanguageDescription.matchFilename(languages, languageName)
    void description
      ?.load()
      .then((support) => {
        if (editor.current === view) view.dispatch({ effects: language.reconfigure(support) })
      })
      .catch(() => {})
    const observer = new MutationObserver(() =>
      view.dispatch({ effects: colors.reconfigure(codeHighlighting()) })
    )
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-code-theme']
    })
    return () => {
      hoverRef.current.dismissHover()
      observer.disconnect()
      editor.current = null
      session.current.initial = view.state.sliceDoc()
      session.current.text = () => session.current.initial
      view.destroy()
    }
  }, [file, displayName, session, readOnly])

  useEffect(() => {
    editor.current?.dispatch({ effects: setGitBlameEffect.of(blameData) })
  }, [blameData])

  useEffect(() => {
    editor.current?.dispatch({ effects: setGitBlameLabelsEffect.of(blameLabels) })
  }, [blameLabels])

  useCodeFind(editor, find, file)

  useEffect(() => {
    const view = editor.current
    if (!view) return
    return applyCodeJumpSelection(view, line, focusSelection)
  }, [file, line, lineRequest, focusSelection, focusSelectionSeq])

  return (
    <div ref={containerRef} className="relative h-full min-w-0">
      <div className="h-full min-w-0" ref={parent} />
      {hover.hoverTarget && (
        <GitBlameHoverCard
          target={hover.hoverTarget}
          onMouseEnter={hover.clearTimers}
          onMouseLeave={hover.scheduleHideHover}
        />
      )}
      <CodeSelectionRefineAction
        projectId={projectId}
        threadId={threadId ?? null}
        logicalPath={file.workspacePath ?? file.path}
        fullText={session.current.text()}
        editorRef={editor}
        selection={codeSel.selection}
        archived={archived}
        onClear={codeSel.clearSelection}
      />
    </div>
  )
}
