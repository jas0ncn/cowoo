import { useLayoutEffect, useRef, useState } from 'react'
import { DaemonRequestError } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'
import type { wooSettingsResource } from './woo-settings-resource'

export function useWooAutosave<T extends object>(
  resource: ReturnType<typeof wooSettingsResource<T>>
) {
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [draft, setDraft] = useState<T>()
  const [error, setError] = useState<'loadError' | 'saveError' | 'conflict'>()
  const [reload, setReload] = useState(0)
  const editor = useRef<(patch: Partial<T>, delay: number) => void>(undefined)
  useLayoutEffect(() => {
    if (!daemon) return
    const controller = new AbortController()
    const { signal } = controller
    let timer: ReturnType<typeof setTimeout> | undefined
    let flush: (() => void) | undefined
    setDraft(undefined)
    setError(undefined)
    void resource
      .load(daemon, signal)
      .then((initial) => {
        if (signal.aborted) return
        let current = initial
        const write = resource.editor(daemon, initial)
        setDraft(initial)
        editor.current = (patch, delay) => {
          clearTimeout(timer)
          const value = { ...current, ...patch }
          current = value
          setDraft(value)
          setError(undefined)
          flush = () => {
            flush = undefined
            void write(value)
              .then((saved) => {
                if (signal.aborted || current !== value || !saved) return
                current = saved
                setDraft(saved)
              })
              .catch((e) => {
                if (!signal.aborted && current === value)
                  setError(
                    e instanceof DaemonRequestError && e.status === 409 ? 'conflict' : 'saveError'
                  )
              })
          }
          if (delay) timer = setTimeout(flush, delay)
          else flush()
        }
      })
      .catch(() => {
        if (!signal.aborted) setError('loadError')
      })
    return () => {
      controller.abort()
      clearTimeout(timer)
      flush?.()
      editor.current = undefined
    }
  }, [daemon, resource, reload])
  const update = (patch: Partial<T>, delay = 0) => editor.current?.(patch, delay)
  return {
    draft,
    error,
    update,
    retry: () => (error === 'saveError' ? update({}) : setReload((n) => n + 1))
  }
}
