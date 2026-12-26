import { useCallback, useEffect, useRef, useState } from 'react'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'

export const MEMORY_INDEX = 'MEMORY.md'
export const MEMORY_INDEX_MAX_LINES = 120
export const STRUCTURED_MEMORY_TOPICS = ['pitfalls', 'decisions'] as const
const AUTOSAVE_DELAY_MS = 800

export function isStructuredMemoryTopic(topic: string): boolean {
  return (STRUCTURED_MEMORY_TOPICS as readonly string[]).includes(topic)
}

export function countMemoryLines(content: string): number {
  return content.length === 0 ? 0 : content.split(/\r?\n/).length
}

export type MemorySaveStatus = 'idle' | 'loading' | 'saving' | 'saved' | 'conflict' | 'error'

interface Entry {
  content: string | null
  revision: number | null
  topics?: string[]
}
const entryKey = (file: string) => (file === MEMORY_INDEX ? 'index' : file)

export function useMemoryFile(agentId: string) {
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [topics, setTopics] = useState<string[]>([])
  const [indexLineCount, setIndexLineCount] = useState(0)
  const [file, setFile] = useState(MEMORY_INDEX)
  const [draft, setDraft] = useState('')
  const [status, setStatus] = useState<MemorySaveStatus>('loading')
  const [error, setError] = useState('')
  const path = `/api/owner/agents/${encodeURIComponent(agentId)}/memories`
  const revision = useRef<number | null>(null)
  const base = useRef<string | null>(null)
  const latest = useRef({ file, draft })
  const requestedFile = useRef(MEMORY_INDEX)
  const requestVersion = useRef(0)
  const saving = useRef<Promise<boolean> | null>(null)
  const selecting = useRef(false)
  const statusRef = useRef(status)
  statusRef.current = status
  latest.current = { file, draft }

  const read = useCallback(
    (target: string) => {
      if (!daemon) throw new Error('Daemon unavailable')
      return daemonFetch<Entry>(daemon, path + '/entries/' + encodeURIComponent(entryKey(target)))
    },
    [daemon, path]
  )

  const write = useCallback(
    async (target: string, content: string, force = false): Promise<boolean> => {
      if (saving.current) {
        if (!(await saving.current)) return false
      }
      if (!daemon || base.current === null) return false
      if (content === base.current) return true
      const operation = (async () => {
        setStatus('saving')
        setError('')
        try {
          const expectedRevision = force ? (await read(target)).revision : revision.current
          const saved = await daemonFetch<Entry>(daemon, path + '/edit', {
            method: 'POST',
            body: JSON.stringify({ key: entryKey(target), content, expectedRevision })
          })
          if (requestedFile.current === target) {
            revision.current = saved.revision
            base.current = content
          }
          if (target === MEMORY_INDEX) {
            setIndexLineCount(countMemoryLines(content))
          } else {
            setTopics((prev) => (prev.includes(target) ? prev : [...prev, target].toSorted()))
          }
          setStatus('saved')
          return true
        } catch (failure) {
          if (
            failure &&
            typeof failure === 'object' &&
            'status' in failure &&
            failure.status === 409
          ) {
            setStatus('conflict')
            return false
          }
          setStatus('error')
          setError(failure instanceof Error ? failure.message : String(failure))
          return false
        }
      })()
      saving.current = operation
      try {
        return await operation
      } finally {
        if (saving.current === operation) saving.current = null
      }
    },
    [daemon, path, read]
  )

  const open = useCallback(
    async (target: string) => {
      const version = ++requestVersion.current
      requestedFile.current = target
      setStatus('loading')
      setError('')
      base.current = null
      setFile(target)
      try {
        const snapshot = await read(target)
        if (requestVersion.current !== version) return
        revision.current = snapshot.revision
        const content = snapshot.content ?? ''
        if (snapshot.topics) {
          setTopics(snapshot.topics)
          setIndexLineCount(countMemoryLines(content))
        }
        base.current = content
        latest.current = { file: target, draft: content }
        setDraft(content)
        setStatus('idle')
      } catch (failure) {
        if (requestVersion.current !== version) return
        setStatus('error')
        setError(failure instanceof Error ? failure.message : String(failure))
      }
    },
    [read]
  )

  useEffect(() => {
    void open(MEMORY_INDEX)
  }, [open])

  useEffect(() => {
    if (
      status === 'conflict' ||
      status === 'error' ||
      status === 'loading' ||
      status === 'saving' ||
      base.current === null ||
      draft === base.current
    )
      return
    const timer = setTimeout(() => void write(file, draft), AUTOSAVE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [file, draft, status, write])

  // Flush the pending edit when the editor closes so the debounce never drops it.
  useEffect(
    () => () => {
      if (statusRef.current !== 'conflict') void write(latest.current.file, latest.current.draft)
    },
    [write]
  )

  const select = async (target: string) => {
    if (target === file || selecting.current || status === 'loading' || status === 'conflict')
      return
    selecting.current = true
    try {
      while (base.current !== null && latest.current.draft !== base.current) {
        if (!(await write(file, latest.current.draft))) return
      }
      await open(target)
    } finally {
      selecting.current = false
    }
  }

  return {
    topics,
    indexLineCount:
      file === MEMORY_INDEX && status !== 'loading' && base.current !== null
        ? countMemoryLines(draft)
        : indexLineCount,
    file,
    draft,
    status,
    error,
    clean: (status === 'idle' || status === 'saved') && draft === base.current,
    canEdit: status !== 'loading' && base.current !== null,
    edit: (value: string) => {
      setDraft(value)
      if (status === 'saved' || status === 'error') setStatus('idle')
    },
    select,
    loadLatest: () => open(file),
    overwrite: () => write(file, draft, true)
  }
}
