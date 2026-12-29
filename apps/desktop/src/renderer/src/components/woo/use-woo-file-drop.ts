import { WOO_THREAD_ID } from '@cowoo/shared'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { composerDraftKey } from '@/state/composer-drafts'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { appendComposerAttachmentFiles } from '@/components/thread/use-composer-attachments'
import { useWorkspaceFileDrop } from '@/components/thread/use-workspace-file-drop'

const draftKey = composerDraftKey('', WOO_THREAD_ID)

export function useWooFileDrop(enabled: boolean) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const isSending = useThreadMessagesStore((s) => Boolean(s.sendingByThread[WOO_THREAD_ID]))
  const onDropFiles = useCallback(
    (candidates: Parameters<typeof appendComposerAttachmentFiles>[1]) => {
      void appendComposerAttachmentFiles(draftKey, candidates, (key, fallback, params) =>
        t(key, { defaultValue: fallback, ...params })
      )
    },
    [t]
  )
  return useWorkspaceFileDrop({
    draftKey,
    enabled: enabled && Boolean(daemon),
    isSending,
    onDropFiles
  })
}
