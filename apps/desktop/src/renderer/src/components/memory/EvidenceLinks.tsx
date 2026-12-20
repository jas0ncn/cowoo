import { WOO_THREAD_ID, type MemoryEvidence } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useWorkspaceStore } from '@/state/workspace-store'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'
export function EvidenceLinks({ entries }: { entries: MemoryEvidence[] }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap">
      {' '}
      {entries.map((e) => (
        <Button
          key={e.messageId}
          size="xs"
          variant="link"
          onClick={() => {
            if (e.threadId !== WOO_THREAD_ID && e.projectId)
              useWorkspaceStore.getState().selectThread(e.projectId, e.threadId)
            useComposerDiffRefsStore.getState().jumpToMessage(e.threadId, e.messageId)
          }}
        >
          {t('recall.evidence')} · {new Date(e.at).toLocaleDateString()}
        </Button>
      ))}
    </div>
  )
}
