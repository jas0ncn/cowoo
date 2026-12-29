import type { EditorView } from '@codemirror/view'
import { WOO_THREAD_ID } from '@cowoo/shared'
import { ArrowUp, Loader2, Settings2, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLatestCallback } from '@/lib/use-latest-callback'
import { ComposerAttachMenu } from '@/components/thread/ComposerAttachMenu'
import { ComposerAttachmentStrip } from '@/components/thread/ComposerAttachmentStrip'
import { ComposerStatusBanners } from '@/components/thread/ComposerStatusBanners'
import { ComposerEditor } from '@/components/thread/ComposerEditor'
import { ComposerQuoteCard } from '@/components/thread/MessageQuoteCard'
import { MentionPickerPopover } from '@/components/thread/MentionPickerPopover'
import { useComposerKeyDown } from '@/components/thread/composer-key-handler'
import { useComposerAttachments } from '@/components/thread/use-composer-attachments'
import { useComposerSessionDrop } from '@/components/thread/use-composer-session-drop'
import { Button } from '@/components/ui/button'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'
import { composerDraftKey, useComposerDraft, writeComposerDraft } from '@/state/composer-drafts'
import { useComposerQuotes } from '@/state/composer-quotes'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useThreadStatusStore } from '@/state/thread-status-store'
import { EMPTY_AGENTS, useWorkspaceStore } from '@/state/workspace-store'
import { useComposerSubmit } from '../thread/use-composer-submit'
import { useComposerMentionPicker } from '../thread/use-composer-mention-picker'

const draftKey = composerDraftKey('', WOO_THREAD_ID)

export function WooComposer({
  configured,
  welcome,
  unavailable,
  onSent
}: {
  configured?: boolean
  welcome: boolean
  unavailable: boolean
  onSent: (id: string) => void
}) {
  const openSetup = useUiShellStore((s) => s.openWooSetup)
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const editor = useRef<EditorView | null>(null)
  const draft = useComposerDraft(draftKey, '')
  const quote = useComposerQuotes((s) => s.drafts[draftKey])
  const sending = useThreadMessagesStore((s) => Boolean(s.sendingByThread[WOO_THREAD_ID]))
  const running = useThreadStatusStore((s) => s.byThreadId[WOO_THREAD_ID]?.status === 'running')
  const aborting = useThreadMessagesStore((s) => Boolean(s.abortingByThread[WOO_THREAD_ID]))
  const focus = useComposerDiffRefsStore((s) => s.focusTarget)
  const attachments = useComposerAttachments(draftKey)
  const picker = useComposerMentionPicker({
    editor,
    draft,
    agents: EMPTY_AGENTS,
    mentionAgents: EMPTY_AGENTS,
    projectId: null,
    threadId: WOO_THREAD_ID
  })
  const [sendError, setSendError] = useState('')
  const canSend = Boolean(
    !unavailable &&
    configured &&
    daemon &&
    !sending &&
    !attachments.hasInvalidFolders &&
    (draft.trim() || quote || attachments.items.length > 0)
  )
  const { submit, isSubmitting: submitting } = useComposerSubmit({
    projectId: '',
    threadId: WOO_THREAD_ID,
    recipients: EMPTY_AGENTS,
    onResetPicker: picker.resetMentionPicker,
    revalidateFolders: attachments.revalidateFolders,
    draftKey,
    draft,
    attachments: attachments.items,
    canSend,
    uploadAll: attachments.uploadAll,
    clearAttachments: attachments.clearAttachments,
    onSent,
    onError: setSendError
  })
  const disabled = sending || submitting
  const { sessionDragOver, containerHandlers } = useComposerSessionDrop({
    editor,
    draft,
    threadId: WOO_THREAD_ID,
    disabled: disabled || !configured,
    onPasteCapture: attachments.containerHandlers.onPasteCapture,
    onChange: (text) => writeComposerDraft(draftKey, text),
    onNotice: setSendError
  })
  const handleKeyDownCapture = useComposerKeyDown(editor, picker, submit)

  useEffect(() => {
    if (focus?.draftKey === draftKey) editor.current?.focus()
  }, [focus])

  const handleDraftChange = useLatestCallback((text: string, pos: number) => {
    writeComposerDraft(draftKey, text)
    picker.syncMentionQuery(text, pos, true)
  })

  return (
    <div
      className={
        welcome
          ? 'relative mx-auto w-[min(42rem,90%)] shrink-0'
          : 'thread-content-column relative shrink-0 pb-5 pt-2'
      }
    >
      {picker.pickerOpen && (
        <MentionPickerPopover
          workspace={{ projectId: '', threadId: WOO_THREAD_ID }}
          sessionsPending={picker.sessionsPending}
          options={picker.options}
          activeIndex={picker.clampedIndex}
          totalSessionsInProject={picker.totalSessionsInProject}
          hasMoreSessionsHint={picker.hasMoreSessionsHint}
          hiddenArchivedCount={picker.hiddenArchivedCount}
          onSelect={picker.handleSelectMention}
          onHover={picker.setActiveMentionIndex}
        />
      )}
      <ComposerStatusBanners
        escapeAbortArmed={false}
        notice={attachments.notice}
        error={sendError || null}
        onDismiss={() => {
          setSendError('')
          attachments.dismissNotice()
        }}
      />
      <div
        {...containerHandlers}
        className={`woo-composer rounded-[22px] border px-4 pt-4 pb-3 ${
          sessionDragOver
            ? 'border-dashed border-primary ring-2 ring-brand-soft'
            : 'border-transparent'
        }`}
        onKeyDownCapture={handleKeyDownCapture}
      >
        {sessionDragOver && (
          <div className="mb-2 rounded-lg bg-brand-soft px-2.5 py-1 text-xs font-medium text-brand-text">
            {t('externalSessions.dropToMention', 'Drop to @-mention this session')}
          </div>
        )}
        <ComposerQuoteCard draftKey={draftKey} threadId={WOO_THREAD_ID} />
        <ComposerAttachmentStrip
          threadId={WOO_THREAD_ID}
          draftKey={draftKey}
          items={attachments.items}
          submitting={submitting}
          onRemove={attachments.removeAttachment}
        />
        <ComposerEditor
          editor={editor}
          agents={EMPTY_AGENTS}
          projectId=""
          threadId={WOO_THREAD_ID}
          text={draft}
          hint={t('woo.messageWoo', 'Message Woo…')}
          disabled={disabled}
          onChange={handleDraftChange}
          onCaret={(pos, text) => picker.syncMentionQuery(text, pos)}
        />
        <div className="mt-1 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {configured && (
              <ComposerAttachMenu
                disabled={disabled}
                onPickFiles={attachments.addFiles}
                onPickFolders={attachments.addFolderPaths}
              />
            )}
            {configured === false && (
              <Button
                size="xs"
                variant="ghost"
                className="h-auto min-w-0 whitespace-normal text-left text-brand-text"
                onClick={openSetup}
              >
                <Settings2 className="size-3.5" />
                {t('woo.configureToChat', 'Select an engine to start chatting with Woo.')}
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {running && daemon && (
              <Button
                size="icon-sm"
                variant="outline"
                disabled={aborting}
                aria-label={t('workspace.stop', 'Stop')}
                onClick={() =>
                  void useThreadMessagesStore.getState().abortThread(daemon, WOO_THREAD_ID)
                }
              >
                <Square />
              </Button>
            )}
            <Button
              size="icon"
              className="rounded-full"
              aria-label={t('workspace.send', 'Send')}
              disabled={!canSend || submitting}
              onClick={() => void submit()}
            >
              {submitting ? <Loader2 className="animate-spin" /> : <ArrowUp />}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
