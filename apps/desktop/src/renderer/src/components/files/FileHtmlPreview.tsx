import { isThreadArchived, type ArtifactSelectionRef } from '@cowoo/shared'
import { AlertCircle, ArrowUpRight, X } from 'lucide-react'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useBrowserStore } from '@/state/browser-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { isDesktopHtmlBrowserAvailable } from './html-browser-labels'
import { parseHtmlPreviewMessage, prepareHtmlPreviewDocument } from './html-preview-document'
import { messageLinkTarget } from './message-link-target'
import { StudioInlineAskCard } from './studio/StudioInlineAskCard'
import { StudioSelectionFloatingBar } from './studio/StudioSelectionFloatingBar'
import { dispatchStudioSelection } from './studio/studio-dispatch'
import { useHtmlElementPicker } from './studio/html/use-html-element-picker'
import { useOpenHtmlInBrowser } from './use-open-html-in-browser'
import type { BrowserWorkspace } from './use-workspace-file-request'

const LINK_THROTTLE_MS = 250
const NON_RELATIVE_HREF_RE = /^(?:[\\/]|~|file:|[a-zA-Z]:)/i

export const FileHtmlPreview = memo(function FileHtmlPreview({
  html,
  filePath,
  workspace,
  displayPath,
  localPath,
  dirty,
  initialPickMode = false,
  focusSelection,
  focusSelectionSeq
}: {
  html: string
  filePath: string
  workspace: BrowserWorkspace
  displayPath: string
  localPath?: string
  dirty?: boolean
  initialPickMode?: boolean
  focusSelection?: ArtifactSelectionRef
  focusSelectionSeq?: number
}) {
  const { t } = useTranslation()
  const openHtmlInBrowser = useOpenHtmlInBrowser()
  const archived = useWorkspaceStore((s) =>
    workspace.threadId
      ? isThreadArchived(
          s.threadsByProject[workspace.projectId]?.find((item) => item.id === workspace.threadId)
        )
      : false
  )
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const lastLinkAtRef = useRef(0)
  const [channelToken] = useState(() => crypto.randomUUID())
  const [sandboxLimited, setSandboxLimited] = useState(false)
  const [noticeDismissed, setNoticeDismissed] = useState(false)
  const [asking, setAsking] = useState(false)
  const canOpenInBrowser = isDesktopHtmlBrowserAvailable()

  const picker = useHtmlElementPicker({
    iframeRef,
    channelToken,
    filePath,
    initialPickMode: initialPickMode && !archived,
    focusSelection,
    focusSelectionSeq
  })
  const pickerRef = useRef(picker)
  pickerRef.current = picker

  const srcDoc = useMemo(() => prepareHtmlPreviewDocument(html, channelToken), [html, channelToken])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow || event.origin !== 'null') return
      const msg = parseHtmlPreviewMessage(event.data, channelToken)
      if (!msg) return
      if (msg.type === 'sandbox-limited') {
        setSandboxLimited(true)
        return
      }
      if (msg.type === 'element-picked') {
        pickerRef.current.handlePickedMessage(msg)
        return
      }
      const now = Date.now()
      if (now - lastLinkAtRef.current < LINK_THROTTLE_MS) return
      const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } })
        .userActivation
      if (activation && !activation.isActive) return
      const target = messageLinkTarget(msg.href, filePath)
      if (!target) return
      lastLinkAtRef.current = now
      if (target.kind === 'web') {
        useBrowserStore.getState().openUrl(target.url, msg.shiftKey)
        return
      }
      if (!NON_RELATIVE_HREF_RE.test(msg.href)) {
        useUiShellStore.getState().openTool({
          kind: 'file',
          projectId: workspace.projectId,
          threadId: workspace.threadId,
          path: target.path,
          ...(target.line != null ? { line: target.line } : {})
        })
      }
    }

    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [channelToken, filePath, workspace.projectId, workspace.threadId])

  return (
    <div className="relative flex h-full min-h-0 w-full flex-col">
      {!archived && (
        <div className="flex shrink-0 items-center justify-end border-b border-border/60 bg-muted/30 px-2.5 py-1 text-xs">
          <Button
            type="button"
            size="xs"
            data-html-pick-toggle
            variant={picker.pickMode ? 'secondary' : 'ghost'}
            aria-pressed={picker.pickMode}
            onClick={() => picker.setPickMode((prev) => !prev)}
          >
            {t('studio.pickElement')}
          </Button>
        </div>
      )}
      {sandboxLimited && !noticeDismissed && (
        <div
          role="status"
          className="flex shrink-0 items-center gap-2 border-b border-status-attention/30 bg-status-attention/10 px-3 py-1.5 text-xs text-foreground"
        >
          <AlertCircle className="size-3.5 shrink-0 text-status-attention" aria-hidden />
          <p className="min-w-0 flex-1">
            {t(
              'htmlPreview.sandboxNotice',
              'Sandboxed preview active. Open in browser for external links, cookies, or printing.'
            )}
          </p>
          {canOpenInBrowser && (
            <button
              type="button"
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-medium text-brand-text hover:underline"
              onClick={() =>
                void openHtmlInBrowser({
                  workspace,
                  path: filePath,
                  localPath,
                  displayPath,
                  dirty
                })
              }
            >
              <span>{t('htmlPreview.openInBrowser', 'Open in browser')}</span>
              <ArrowUpRight className="size-3 shrink-0" aria-hidden />
            </button>
          )}
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t('common.close', 'Close')}
            title={t('common.close', 'Close')}
            className="shrink-0 text-muted-foreground hover:text-foreground"
            onClick={() => setNoticeDismissed(true)}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      )}
      <iframe
        ref={iframeRef}
        title={displayPath}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        srcDoc={srcDoc}
        onLoad={picker.syncPickModeOnLoad}
        className="min-h-0 w-full flex-1 border-0 bg-white"
      />
      {picker.picked && !archived && (
        <div className="pointer-events-none absolute inset-x-4 bottom-3 z-30 flex justify-center">
          {asking ? (
            <StudioInlineAskCard
              projectId={workspace.projectId}
              threadId={workspace.threadId}
              selections={[{ ref: picker.picked }]}
              onClose={() => setAsking(false)}
              onSent={() => {
                setAsking(false)
                picker.setPicked(null)
              }}
            />
          ) : (
            <StudioSelectionFloatingBar
              onAsk={() => setAsking(true)}
              onAddToComposer={() => {
                if (!picker.picked) return
                void dispatchStudioSelection({
                  mode: 'composer',
                  projectId: workspace.projectId,
                  threadId: workspace.threadId,
                  selection: { ref: picker.picked },
                  instruction: ''
                }).then((res) => {
                  if (res.ok) picker.setPicked(null)
                })
              }}
              onClear={() => {
                setAsking(false)
                picker.setPicked(null)
              }}
            />
          )}
        </div>
      )}
    </div>
  )
})
