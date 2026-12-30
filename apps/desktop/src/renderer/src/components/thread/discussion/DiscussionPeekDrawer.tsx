import type { ThreadDiscussion } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DiscussionFeed } from './DiscussionFeed'
import { openDiscussion } from './discussion-controls'
export function DiscussionPeekDrawer({
  discussion,
  projectId
}: {
  discussion: ThreadDiscussion
  projectId: string
}) {
  const { t } = useTranslation()
  return (
    <div className="border-t border-border/60 bg-muted/25">
      <DiscussionFeed key={discussion.id} projectId={projectId} d={discussion} active compact />
      <footer className="flex items-center justify-between gap-2 border-t border-border/40 px-3 py-1.5 text-[11px] text-muted-foreground">
        {t('discussion.archiveHint')}
        <Button
          variant="ghost"
          size="xs"
          className="text-brand-text"
          onClick={() => openDiscussion(projectId, discussion)}
        >
          {t('discussion.openRight')} →
        </Button>
      </footer>
    </div>
  )
}
