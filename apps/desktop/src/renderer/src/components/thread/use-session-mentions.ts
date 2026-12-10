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
  projectId: string,
  threadId: string,
  query: string,
  enabled: boolean
): SessionMentionsResponse {
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [state, setState] = useState<{ url: string; data: SessionMentionsResponse }>()
  const params = new URLSearchParams()
  if (query.trim()) params.set('q', query.trim())
  if (threadId) params.set('threadId', threadId)
  const url = `/api/projects/${encodeURIComponent(projectId)}/sessions/mentions?${params}`

  useEffect(() => {
    if (!daemon || !enabled || !projectId) return
    const abort = new AbortController()
    const timer = setTimeout(() => {
      void daemonFetch<SessionMentionsResponse>(daemon, url, { signal: abort.signal }).then(
        (data) => {
          if (!abort.signal.aborted) setState({ url, data })
        },
        () => {
          // Keep previous snapshot or empty list on transient error.
        }
      )
    }, 90)
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [daemon, url, enabled, projectId])

  return state?.url === url ? state.data : EMPTY_RESPONSE
}
