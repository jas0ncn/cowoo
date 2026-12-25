import { displayWorkspacePath, type FileBrowserPreview } from '@cowoo/shared'
import { FolderOpen } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { formatFileSize } from '@/components/thread/file-attachment-meta'
import {
  isPendingFolderAttachment,
  useComposerAttachmentsStore
} from '@/state/composer-attachments-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { toolTabId, type WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import { FileAddressBar } from './FileAddressBar'
import { FileDefaultAppButton } from './FileDefaultAppButton'
import { FileUnavailable } from './WorkspaceImage'
import { fileManagerActionLabel, isDesktopFileManagerAvailable } from './file-manager-labels'
import { useOpenInFileManager } from './use-open-in-file-manager'
import { PdfLoadingSkeleton } from './pdf/PdfLoadingSkeleton'

const FilePdfPreview = lazy(() => import('./pdf/FilePdfPreview'))

export function DraftPdfTabPanel({
  tab,
  scope
}: {
  readonly tab: WorkspaceFileTab
  readonly scope: string
}) {
  const { t } = useTranslation()
  const draftRef = tab.draftAttachment!
  const item = useComposerAttachmentsStore((s) =>
    s.itemsByDraft[draftRef.draftKey]?.find((entry) => entry.localId === draftRef.localId)
  )
  const id = toolTabId(tab)
  const fileName = tab.displayName ?? tab.path

  useEffect(() => {
    if (!item || isPendingFolderAttachment(item)) {
      useUiShellStore.getState().closeTool(id, scope)
    }
  }, [item, id, scope])

  return (
    <section className="flex h-full flex-col">
      <FileAddressBar
        workspace={tab}
        displayName={fileName}
        file={{ path: fileName, workspacePath: null }}
        hideCopyPath
        hideShellActions
      />
      {!item || isPendingFolderAttachment(item) ? (
        <FileUnavailable
          name={fileName}
          hint={t('pdfPreview.draftExpired', 'This draft PDF attachment is no longer available.')}
        />
      ) : (
        <Suspense fallback={<PdfLoadingSkeleton />}>
          <FilePdfPreview
            tabId={id}
            fileName={fileName}
            source={{ kind: 'blob', blob: item.file, localId: item.localId }}
          />
        </Suspense>
      )}
    </section>
  )
}

export function AttachmentPdfTabPanel({ tab }: { readonly tab: WorkspaceFileTab }) {
  const id = toolTabId(tab)
  const fileName = tab.displayName ?? tab.path
  const [missing, setMissing] = useState(false)
  const addressFile = { path: fileName, workspacePath: null }

  return (
    <section className="flex h-full flex-col">
      <FileAddressBar
        workspace={tab}
        displayName={fileName}
        attachmentId={tab.attachmentId}
        file={addressFile}
        missing={missing}
        hideCopyPath
      />
      <Suspense fallback={<PdfLoadingSkeleton />}>
        <FilePdfPreview
          tabId={id}
          fileName={fileName}
          source={{
            kind: 'attachment',
            threadId: tab.threadId!,
            attachmentId: tab.attachmentId!
          }}
          errorActions={
            <FileDefaultAppButton
              file={addressFile}
              workspace={tab}
              attachmentId={tab.attachmentId}
            />
          }
          onStatusChange={(next) => setMissing(next === 'missing')}
        />
      </Suspense>
    </section>
  )
}

export function WorkspacePdfPreviewBody({
  tab,
  file,
  reloadToken
}: {
  readonly tab: WorkspaceFileTab
  readonly file: Extract<FileBrowserPreview, { kind: 'pdf' }>
  readonly reloadToken: number
}) {
  const { t } = useTranslation()
  const openInFileManager = useOpenInFileManager()
  const id = toolTabId(tab)
  const targetPath = file.workspacePath ?? file.path
  const displayPath = file.workspacePath ? displayWorkspacePath(file.workspacePath) : file.path
  const fileName = tab.displayName ?? file.path.split(/[\\/]/).pop() ?? file.path
  const canReveal = isDesktopFileManagerAvailable()

  const reveal = () => {
    void openInFileManager({
      workspace: tab,
      path: targetPath,
      displayPath,
      mode: 'reveal',
      localPath: file.localPath
    })
  }

  if (!file.previewable) {
    return (
      <FileUnavailable
        name={fileName}
        hint={t('pdfPreview.oversizedHint', {
          size: formatFileSize(file.sizeBytes),
          defaultValue:
            'This file ({{size}}) exceeds the 50 MB inline preview limit. Open it in your default app instead.'
        })}
        revealLabel={canReveal ? fileManagerActionLabel(t, 'reveal') : undefined}
        onReveal={canReveal ? reveal : undefined}
      >
        <FileDefaultAppButton variant="default" file={file} workspace={tab} />
      </FileUnavailable>
    )
  }

  return (
    <Suspense fallback={<PdfLoadingSkeleton />}>
      <FilePdfPreview
        tabId={id}
        fileName={fileName}
        source={{
          kind: 'workspace',
          projectId: tab.projectId,
          threadId: tab.threadId,
          path: targetPath
        }}
        reloadToken={reloadToken}
        errorActions={
          <>
            <FileDefaultAppButton file={file} workspace={tab} />
            {canReveal && (
              <Button variant="outline" size="sm" onClick={reveal}>
                <FolderOpen className="size-3.5 shrink-0" />
                <span className="whitespace-nowrap">{fileManagerActionLabel(t, 'reveal')}</span>
              </Button>
            )}
          </>
        }
      />
    </Suspense>
  )
}
