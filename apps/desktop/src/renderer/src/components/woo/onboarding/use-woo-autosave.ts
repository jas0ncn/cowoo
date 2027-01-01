import { subscribe } from '../../memory/memory-client'
import { useLayoutEffect, useRef, useState } from 'react'
import { DaemonRequestError } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'
import type { wooSettingsResource } from './woo-settings-resource'

export function useWooAutosave<T extends object>(
  resource: ReturnType<typeof wooSettingsResource<T>>,
  sync: boolean | ((listener: () => void) => () => void) = false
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
    let dirty = false
    let deferred = false
    let generation = 0
    let refresh: (() => void) | undefined
    const unsubscribe = sync
      ? (sync === true ? subscribe : sync)(() => {
          if (dirty) deferred = true
          else if (refresh) refresh()
          else setReload((n) => n + 1)
        })
      : undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let flush: (() => void) | undefined
    setDraft(undefined)
    setError(undefined)
    void resource
      .load(daemon, signal)
      .then((initial) => {
        if (signal.aborted) return
        let current = initial
        let write = resource.editor(daemon, initial)
        refresh = () => {
          const request = ++generation
          void resource
            .load(daemon, signal)
            .then((next) => {
              if (signal.aborted || dirty || request !== generation) return
              current = next
              write = resource.editor(daemon, next)
              setDraft(next)
              setError(undefined)
            })
            .catch(() => {
              if (!signal.aborted && !dirty && request === generation) setError('loadError')
            })
        }
        setDraft(initial)
        editor.current = (patch, delay) => {
          generation++
          dirty = true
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
                dirty = false
                if (deferred) {
                  deferred = false
                  refresh?.()
                }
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
      unsubscribe?.()
      controller.abort()
      clearTimeout(timer)
      flush?.()
      editor.current = undefined
    }
  }, [daemon, resource, reload, sync])
  const update = (patch: Partial<T>, delay = 0) => editor.current?.(patch, delay)
  return {
    draft,
    error,
    update,
    retry: () => (error === 'saveError' ? update({}) : setReload((n) => n + 1))
  }
}
