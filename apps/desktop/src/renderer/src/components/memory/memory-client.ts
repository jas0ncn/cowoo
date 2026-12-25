import type { UserProfileView } from '@cowoo/shared'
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
export function useMemoryQuery<T>(path: string | null, refreshAfter?: (data: T) => number | null) {
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [tick, refresh] = useState(0)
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
  }, [path, daemon, version, tick])
  useEffect(() => {
    if (!refreshAfter || snapshot?.path !== path || snapshot.daemon !== daemon) return
    const delay = snapshot.error ? 5000 : snapshot.data ? refreshAfter(snapshot.data) : null
    if (delay === null) return
    const timer = setTimeout(() => refresh((n) => n + 1), delay)
    return () => clearTimeout(timer)
  }, [snapshot, path, daemon, refreshAfter])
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

function profileRefreshDelay(data: UserProfileView) {
  if (data.running) return 2000
  if (!data.pending || data.dueAt === null) return null
  return Math.max(1000, Math.min(60000, data.dueAt - Date.now() + 250))
}

export function useOwnerProfile() {
  return useMemoryQuery<UserProfileView>('/api/owner/profile', profileRefreshDelay)
}
