import { WOO_THREAD_ID, type MemoryEvidence } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useWorkspaceStore } from '@/state/workspace-store'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'
export function EvidenceLinks({ entries }: { entries: MemoryEvidence[] }) {
  const { t, i18n } = useTranslation()
  const projects = useWorkspaceStore((s) => s.projects)
  return (
    <div className="flex min-w-0 flex-col items-start">
      {' '}
      {entries.map((e) => (
        <Button
          key={e.messageId}
          className="max-w-full"
          size="xs"
          variant="link"
          onClick={() => {
            if (e.threadId !== WOO_THREAD_ID && e.projectId)
              useWorkspaceStore.getState().selectThread(e.projectId, e.threadId)
            useComposerDiffRefsStore.getState().jumpToMessage(e.threadId, e.messageId)
          }}
        >
          <span className="truncate">
            {projects.find((p) => p.id === e.projectId)?.name || t('recall.evidence')}
          </span>
          <time className="shrink-0">
            {new Date(e.at).toLocaleString(i18n.resolvedLanguage, {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit'
            })}
          </time>
        </Button>
      ))}
    </div>
  )
}
