import { parseThreadLink, type Thread } from '@cowoo/shared'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'

export function ConversationThreadLink({
  href,
  children
}: {
  readonly href: string
  readonly children?: ReactNode
}) {
  const { t } = useTranslation()
  const [error, setError] = useState(false)
  const [loading, setLoading] = useState(false)

  const target = parseThreadLink(href)
  const title = useWorkspaceStore(
    (state) =>
      target &&
      state.threadsByProject[target.projectId]?.find(({ id }) => id === target.threadId)?.title
  )

  async function openThread() {
    if (!target || loading) return

    const workspace = useWorkspaceStore.getState()
    setError(false)
    setLoading(true)
    try {
      if (!workspace.threadsByProject[target.projectId]) {
        await workspace.loadProjectChildren(target.projectId)
      }
      let thread = useWorkspaceStore
        .getState()
        .threadsByProject[target.projectId]?.find(({ id }) => id === target.threadId)
      if (!thread && workspace.daemon) {
        const { threads } = await daemonFetch<{ threads: Thread[] }>(
          workspace.daemon,
          `/api/projects/${encodeURIComponent(target.projectId)}/threads`
        )
        thread = threads.find(({ id }) => id === target.threadId)
      }
      if (!thread) {
        setError(true)
        return
      }

      workspace.upsertThread(thread)
      workspace.selectThread(thread.projectId, thread.id)
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <a
        href={href}
        aria-busy={loading}
        className="inline cursor-pointer text-brand-text underline underline-offset-2"
        onClick={(event) => {
          event.preventDefault()
          void openThread()
        }}
      >
        {children ?? title ?? t('diff.originThread')}
      </a>
      {error && (
        <span role="alert" className="ml-1 text-destructive">
          {t('workspace.threadLinkUnavailable')}
        </span>
      )}
    </>
  )
}
