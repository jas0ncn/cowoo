import type { SessionMentionsResponse } from '@cowoo/shared'
import { useEffect, useState } from 'react'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'

const EMPTY_RESPONSE: SessionMentionsResponse = {
  items: [],
  totalInProject: 0,
  hiddenArchivedCount: 0
}

/**
 * Fetches live session mentions independently with a 90ms debounce so slow external providers
 * never block agent or file autocomplete in the composer popover.
 */
export function useSessionMentions(
  projectId: string | null,
  threadId: string,
  query: string,
  enabled: boolean
): SessionMentionsResponse | null {
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [state, setState] = useState<{ url: string; data: SessionMentionsResponse }>()
  const params = new URLSearchParams()
  if (query.trim()) params.set('q', query.trim())
  if (threadId) params.set('threadId', threadId)
  const url = projectId
    ? `/api/projects/${encodeURIComponent(projectId)}/sessions/mentions?${params}`
    : `/api/sessions/mentions?${params}`

  useEffect(() => {
    setState(undefined)
    if (!daemon || !enabled) return
    if (projectId === '') return
    const abort = new AbortController()
    const timer = setTimeout(() => {
      void daemonFetch<SessionMentionsResponse>(daemon, url, { signal: abort.signal }).then(
        (data) => {
          if (!abort.signal.aborted) setState({ url, data })
        },
        () => {
          if (!abort.signal.aborted) setState({ url, data: EMPTY_RESPONSE })
        }
      )
    }, 90)
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [daemon, url, enabled, projectId])

  if (!daemon || !enabled || projectId === '') return EMPTY_RESPONSE
  return state?.url === url ? state.data : null
}
