import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { FileFindBarProps } from './FileFindBar'
import {
  EMPTY_FIND_RESULT,
  type FileFindHandle,
  type FileFindQuery,
  type FileFindResult
} from './file-find'
import { useDebouncedValue } from './use-debounced-value'
import { useMarkdownFind } from './use-markdown-find'

export interface FileFindController {
  open: boolean
  bar: FileFindBarProps
  codeFind: {
    enabled: boolean
    query: FileFindQuery
    handleRef: RefObject<FileFindHandle | null>
    onResult(result: FileFindResult): void
  }
  panelRef: RefObject<HTMLElement | null>
  contentRef: RefObject<HTMLDivElement | null>
  markdownRef: RefObject<HTMLDivElement | null>
}

function isEditableTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  if (!element) return false
  if (element.isContentEditable) return true
  return (
    element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.tagName === 'SELECT'
  )
}

function isPanelVisible(panel: HTMLElement | null): boolean {
  if (!panel || panel.offsetParent === null) return false
  const sidebar = panel.closest('#workspace-right-sidebar')
  return sidebar?.getAttribute('data-open') === 'true'
}

export function useFileFind({
  mode,
  contentKey,
  onDelegateFind
}: {
  mode: 'code' | 'markdown' | 'delegate' | 'none'
  contentKey: string
  onDelegateFind(): void
}): FileFindController {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [wholeWord, setWholeWord] = useState(false)
  const [regex, setRegex] = useState(false)
  const [result, setResult] = useState<FileFindResult>(EMPTY_FIND_RESULT)
  const debounced = useDebouncedValue(query, 150)
  const findQuery = useMemo<FileFindQuery>(
    () => ({ query: debounced, caseSensitive, wholeWord, regex }),
    [debounced, caseSensitive, wholeWord, regex]
  )
  const markdownHandle = useRef<FileFindHandle | null>(null)
  const codeHandle = useRef<FileFindHandle | null>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const markdownRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const openRef = useRef(open)
  openRef.current = open
  const shortcut = useRef({ mode, onDelegateFind })
  shortcut.current = { mode, onDelegateFind }
  const barEnabled = mode === 'code' || mode === 'markdown'

  useEffect(() => {
    if (!barEnabled) setOpen(false)
  }, [barEnabled])

  useMarkdownFind({
    containerRef: markdownRef,
    scrollRef: contentRef,
    contentKey,
    enabled: mode === 'markdown' && open,
    query: findQuery,
    handleRef: markdownHandle,
    onResult: setResult
  })

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { mode: activeMode, onDelegateFind: delegate } = shortcut.current
      if (activeMode === 'none') return
      const panel = panelRef.current
      if (!isPanelVisible(panel)) return
      if (event.key === 'Escape' && openRef.current) {
        setOpen(false)
        return
      }
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      if (event.key.toLowerCase() !== 'f') return
      const inside = panel?.contains(event.target as Node) ?? false
      if (!inside && isEditableTarget(event.target)) return
      event.preventDefault()
      if (activeMode === 'delegate') delegate()
      else setOpen(true)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const step = (forward: boolean) => {
    const handle = mode === 'markdown' ? markdownHandle.current : codeHandle.current
    handle?.step(forward)
  }
  const bar: FileFindBarProps = {
    query,
    active: result.active,
    total: result.total,
    truncated: result.truncated,
    caseSensitive,
    wholeWord,
    regex,
    onChangeQuery: setQuery,
    onToggleCase: () => setCaseSensitive((value) => !value),
    onToggleWholeWord: () => setWholeWord((value) => !value),
    onToggleRegex: () => setRegex((value) => !value),
    onStep: step,
    onClose: () => setOpen(false)
  }
  return {
    open: open && barEnabled,
    bar,
    codeFind: { enabled: true, query: findQuery, handleRef: codeHandle, onResult: setResult },
    panelRef,
    contentRef,
    markdownRef
  }
}
