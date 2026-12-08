import { useEffect, useRef, type RefObject } from 'react'
import type { EditorView } from '@codemirror/view'
import { createCodeFindState, resetCodeFind, runCodeFind, stepCodeFind } from './code-find'
import type { FileFindHandle, FileFindQuery, FileFindResult } from './file-find'

interface CodeFindOptions {
  enabled: boolean
  query?: FileFindQuery
  handleRef: RefObject<FileFindHandle | null>
  onResult(result: FileFindResult): void
}

export function useCodeFind(
  editor: RefObject<EditorView | null>,
  find: CodeFindOptions | undefined,
  revision: unknown
): void {
  const state = useRef(createCodeFindState())
  const report = useRef(find?.onResult)
  report.current = find?.onResult

  useEffect(() => {
    const handleRef = find?.handleRef
    if (!handleRef) return
    handleRef.current = {
      step(forward) {
        const view = editor.current
        if (view) stepCodeFind(view, state.current, forward, (result) => report.current?.(result))
      }
    }
    return () => void (handleRef.current = null)
  }, [editor, find?.handleRef])

  useEffect(() => {
    const view = editor.current
    if (!view) return
    const notify = (result: FileFindResult) => report.current?.(result)
    if (!find?.enabled || !find.query) {
      resetCodeFind(view, state.current, notify)
      return
    }
    runCodeFind(view, state.current, find.query, notify)
  }, [editor, find?.enabled, find?.query, revision])
}
