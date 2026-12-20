import { useEffect, useState, useSyncExternalStore } from 'react'
import { daemonFetch, DaemonRequestError } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'

let epoch = 0
const listeners = new Set<() => void>()
export function invalidateMemories() {
  epoch++
  listeners.forEach((listener) => listener())
}
export function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export const memoryBase = (agent?: string) =>
  '/api/owner/' + (agent ? 'agents/' + encodeURIComponent(agent) + '/' : '') + 'memories'
export function useMemoryQuery<T>(path: string | null) {
  const daemon = useWorkspaceStore((s) => s.daemon)
  const version = useSyncExternalStore(subscribe, () => epoch)
  const [snapshot, set] = useState<{
    path: string
    daemon: typeof daemon
    data?: T
    error?: boolean
  }>()
  useEffect(() => {
    if (!daemon || !path) return
    const controller = new AbortController()
    const { signal } = controller
    void daemonFetch<T>(daemon, path, { signal })
      .then((data) => {
        if (!signal.aborted) set({ path, daemon, data })
      })
      .catch(() => {
        if (!signal.aborted) set({ path, daemon, error: true })
      })
    return () => controller.abort()
  }, [path, daemon, version])
  return snapshot && snapshot.daemon === daemon && snapshot.path === path
    ? snapshot
    : { error: !daemon, data: undefined }
}
export function useMemoryAction() {
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run(path: string, body: object, done?: () => void) {
    if (busy) return
    setError('')
    setBusy(true)
    try {
      if (!daemon) throw new Error()
      await daemonFetch(daemon, path, {
        method: 'POST',
        body: JSON.stringify({ operationId: crypto.randomUUID(), ...body })
      })
      invalidateMemories()
      done?.()
    } catch (e) {
      setError(
        e instanceof DaemonRequestError && [404, 409].includes(e.status) ? 'changed' : 'failed'
      )
      invalidateMemories()
    } finally {
      setBusy(false)
    }
  }
  return { run, error, busy }
}
