import type { DiffQuoteReference, GitChangeSection, GitDiffLineAttribution } from '@cowoo/shared'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EMPTY_AGENTS, EMPTY_THREADS, useWorkspaceStore } from '@/state/workspace-store'
import type { DiffHunk } from './diff-patch-parser'
import {
  dispatchDiffInlineQuestion,
  dispatchDiffQuoteToComposer,
  readDiffTextSelectionRange
} from './diff-selection-dispatch'
import {
  buildDiffQuoteFromSelection,
  extractSelectedLines,
  resolveDiffRoutingOptions,
  type DiffLineSelection,
  type DiffRoutingOption
} from './diff-selection-routing'

export interface AskedLineMarker {
  readonly threadId: string
  readonly messageId: string
}

export interface UseDiffLineSelectionParams {
  readonly projectId: string
  readonly threadId: string
  readonly repoId: string
  readonly repoName: string
  readonly path: string
  readonly section: GitChangeSection
  readonly commitSha?: string
  readonly commitShortSha?: string
  readonly commitSubject?: string
  readonly hunks: readonly DiffHunk[]
  readonly lineAttributions: readonly GitDiffLineAttribution[] | undefined
}

export function useDiffLineSelection(params: UseDiffLineSelectionParams) {
  const [selection, setSelection] = useState<DiffLineSelection | null>(null)
  const [inlineAskOpen, setInlineAskOpen] = useState(false)
  const [selectedOptionKey, setSelectedOptionKey] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [addedToast, setAddedToast] = useState<string | null>(null)
  const [askedMarkers, setAskedMarkers] = useState<Record<string, AskedLineMarker>>({})
  const dragRef = useRef<{
    hunkIndex: number
    side: 'inline' | 'old' | 'new'
    anchor: number
  } | null>(null)

  const agents = useWorkspaceStore((s) => s.agentsByProject[params.projectId] ?? EMPTY_AGENTS)
  const threads = useWorkspaceStore((s) => s.threadsByProject[params.projectId] ?? EMPTY_THREADS)
  const project = useWorkspaceStore((s) => s.projects.find((p) => p.id === params.projectId))
  const currentThreadId = useWorkspaceStore((s) => s.activeThreadId) ?? params.threadId

  useEffect(() => {
    setSelection(null)
    setInlineAskOpen(false)
  }, [params.repoId, params.path, params.section, params.commitSha])

  useEffect(() => {
    const clearDrag = () => {
      dragRef.current = null
    }
    window.addEventListener('pointerup', clearDrag)
    return () => window.removeEventListener('pointerup', clearDrag)
  }, [])

  const activeHunk = selection ? params.hunks[selection.hunkIndex] : undefined
  const routingOptions = useMemo<DiffRoutingOption[]>(() => {
    if (!selection || !activeHunk) return []
    return resolveDiffRoutingOptions({
      selectedLines: extractSelectedLines(activeHunk, selection),
      lineAttributions: params.lineAttributions,
      threads,
      agents,
      currentThreadId,
      managerAgentId: project?.managerAgentId
    })
  }, [
    selection,
    activeHunk,
    params.lineAttributions,
    threads,
    agents,
    currentThreadId,
    project?.managerAgentId
  ])

  const activeOption = useMemo(
    () => routingOptions.find((o) => o.key === selectedOptionKey) ?? routingOptions[0],
    [routingOptions, selectedOptionKey]
  )

  const activeQuote = useMemo<DiffQuoteReference | null>(() => {
    if (!selection || !activeHunk) return null
    return buildDiffQuoteFromSelection({
      ...params,
      hunk: activeHunk,
      selection,
      primaryRoute: activeOption
    })
  }, [selection, activeHunk, params, activeOption])

  const clearSelection = useCallback(() => {
    setSelection(null)
    setInlineAskOpen(false)
    setSelectedOptionKey('')
  }, [])

  const handleLinePointerDown = useCallback(
    (hunkIndex: number, side: 'inline' | 'old' | 'new', lineIdx: number, shiftKey: boolean) => {
      setInlineAskOpen(false)
      if (shiftKey && selection && selection.hunkIndex === hunkIndex && selection.side === side) {
        setSelection({ hunkIndex, side, startIdx: selection.startIdx, endIdx: lineIdx })
        setSelectedOptionKey('')
        return
      }
      if (
        !shiftKey &&
        selection?.hunkIndex === hunkIndex &&
        selection.side === side &&
        selection.startIdx === lineIdx &&
        selection.endIdx === lineIdx
      ) {
        clearSelection()
        return
      }
      dragRef.current = { hunkIndex, side, anchor: lineIdx }
      setSelection({ hunkIndex, side, startIdx: lineIdx, endIdx: lineIdx })
      setSelectedOptionKey('')
    },
    [selection, clearSelection]
  )

  const handleLinePointerEnter = useCallback(
    (hunkIndex: number, side: 'inline' | 'old' | 'new', lineIdx: number) => {
      const drag = dragRef.current
      if (!drag || drag.hunkIndex !== hunkIndex || drag.side !== side) return
      setSelection({ hunkIndex, side, startIdx: drag.anchor, endIdx: lineIdx })
    },
    []
  )

  const handleTextSelectionMouseUp = useCallback(
    (hunkIndex: number, side: 'inline' | 'old' | 'new') => {
      const range = readDiffTextSelectionRange(hunkIndex, side)
      if (!range) return
      setInlineAskOpen(false)
      setSelection({ hunkIndex, side, ...range })
      setSelectedOptionKey('')
    },
    []
  )

  const handleAddToComposer = useCallback(() => {
    if (!activeOption || !activeQuote) return
    const targetName = dispatchDiffQuoteToComposer(params.projectId, activeOption, activeQuote)
    setAddedToast(targetName)
    window.setTimeout(() => setAddedToast((prev) => (prev === targetName ? null : prev)), 2200)
    clearSelection()
  }, [activeOption, activeQuote, params.projectId, clearSelection])

  const handleSubmitInlineAsk = useCallback(
    async (question: string) => {
      if (!activeOption || !activeQuote || !selection) return
      setSubmitting(true)
      try {
        const messageId = await dispatchDiffInlineQuestion(
          params.projectId,
          activeOption,
          activeQuote,
          question
        )
        if (messageId) {
          const endIdx = Math.max(selection.startIdx, selection.endIdx)
          setAskedMarkers((prev) => ({
            ...prev,
            [`${selection.hunkIndex}:${endIdx}`]: { threadId: activeOption.threadId, messageId }
          }))
        }
        clearSelection()
      } finally {
        setSubmitting(false)
      }
    },
    [activeOption, activeQuote, selection, params.projectId, clearSelection]
  )

  useEffect(() => {
    if (!selection || inlineAskOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') clearSelection()
      else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setInlineAskOpen(true)
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'l') {
        event.preventDefault()
        handleAddToComposer()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selection, inlineAskOpen, clearSelection, handleAddToComposer])

  return {
    selection,
    inlineAskOpen,
    setInlineAskOpen,
    routingOptions,
    activeOption,
    selectedOptionKey,
    setSelectedOptionKey,
    activeQuote,
    submitting,
    addedToast,
    askedMarkers,
    clearSelection,
    handleLinePointerDown,
    handleLinePointerEnter,
    handleTextSelectionMouseUp,
    handleAddToComposer,
    handleSubmitInlineAsk
  }
}
