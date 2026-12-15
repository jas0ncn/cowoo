import type { EditorView } from '@codemirror/view'
import type { Agent } from '@cowoo/shared'
import { memo, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLatestCallback } from '@/lib/use-latest-callback'
import { composerDraftKey, useComposerDraft, writeComposerDraft } from '@/state/composer-drafts'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { EMPTY_AGENTS, useWorkspaceStore } from '@/state/workspace-store'
import { ComposerActionBar } from './ComposerActionBar'
import { ComposerAttachmentStrip } from './ComposerAttachmentStrip'
import { ComposerMarkdownComments, useHasComposerReferences } from './ComposerMarkdownComments'
import { ComposerQuoteCard } from './MessageQuoteCard'
import { ComposerDiffRefStrip } from './ComposerDiffRefStrip'
import { ComposerEditor } from './ComposerEditor'
import { ComposerQueueDock } from './ComposerQueueDock'
import { ComposerStatusBanners } from './ComposerStatusBanners'
import { handleComposerKeyDown } from './composer-key-handler'
import { stripLeadingAgentMentions } from './composer-mention-parser'
import { MentionPickerPopover } from './MentionPickerPopover'
import { useComposerAgentOptions } from './use-composer-agent-options'
import { useComposerAttachments } from './use-composer-attachments'
import { useComposerRouting } from './use-composer-routing'
import { useComposerSessionDrop } from './use-composer-session-drop'
import { useComposerSubmit } from './use-composer-submit'
import { useDefaultComposerAgent } from './use-composer-target'
import { useThreadAbort } from './use-escape-abort'

export const ThreadComposer = memo(function ThreadComposer({
  projectId,
  threadId,
  directAgent
}: {
  readonly projectId: string
  readonly directAgent?: Agent
  readonly threadId: string
}) {
  const { t } = useTranslation()
  const editor = useRef<EditorView | null>(null)
  const roster = useWorkspaceStore((s) => s.agentsByProject[projectId] ?? EMPTY_AGENTS)
  const thread = useWorkspaceStore((s) =>
    threadId
      ? s.threadsByProject[projectId]?.find((item) => item.id === threadId)
      : directAgent
        ? undefined
        : s.taskThreadDrafts[projectId]
  )
  const agents = useMemo(() => roster.filter((agent) => agent.archivedAt == null), [roster])
  const isSending = useThreadMessagesStore((s) => Boolean(s.sendingByThread[threadId]))
  const errorMessage = useThreadMessagesStore((s) => s.errorByThread[threadId] ?? null)
  const draftKey = composerDraftKey(projectId, threadId, directAgent?.id)
  const hasReferences = useHasComposerReferences(draftKey)
  const preferred = useDefaultComposerAgent(projectId, threadId, agents, directAgent)
  const draft = useComposerDraft(draftKey, preferred.mention)
  const [sendError, setSendError] = useState('')
  const { savingOptions, onChangeModel, onPermission } = useComposerAgentOptions(
    projectId,
    threadId,
    directAgent,
    setSendError
  )
  const attachments = useComposerAttachments(draftKey)
  const { picker, recipients, pickerAgents, activeTarget, hasMention } = useComposerRouting({
    agents,
    draft,
    directAgent,
    defaultAgent: preferred.agent,
    editor,
    projectId,
    threadId,
    thread
  })
  const { sessionDragOver, containerHandlers } = useComposerSessionDrop({
    editor,
    draft,
    threadId,
    disabled: isSending || !activeTarget,
    onPasteCapture: attachments.containerHandlers.onPasteCapture,
    onChange: (text) => writeComposerDraft(draftKey, text),
    onNotice: setSendError
  })
  const { isRunning, isAborting, escapeAbortArmed, handleAbort } = useThreadAbort({
    projectId,
    threadId,
    pickerOpen: picker.pickerOpen
  })
  const hasDraftContent =
    (directAgent ? draft.trim() : stripLeadingAgentMentions(draft, agents)).length > 0
  const canSend =
    !isSending &&
    !savingOptions &&
    recipients.length > 0 &&
    (hasDraftContent || attachments.items.length > 0 || hasReferences)
  const { submit: handleSubmit, isSubmitting } = useComposerSubmit({
    projectId,
    threadId,
    directAgentId: directAgent?.id,
    draftKey,
    draft,
    proposedMention: !directAgent && !hasMention ? preferred.mention : undefined,
    recipients,
    attachments: attachments.items,
    canSend,
    uploadAll: attachments.uploadAll,
    clearAttachments: attachments.clearAttachments,
    onResetPicker: picker.resetMentionPicker,
    onError: setSendError
  })
  const handleKeyDownCapture = useLatestCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    handleComposerKeyDown({
      event,
      editor: editor.current,
      pickerOpen: picker.pickerOpen,
      options: picker.options,
      clampedIndex: picker.clampedIndex,
      activeMentionStart: picker.activeMentionRange?.start ?? null,
      setActiveMentionIndex: picker.setActiveMentionIndex,
      setDismissedAtStart: picker.setDismissedAtStart,
      onSelectMention: picker.handleSelectMention,
      onSubmit: handleSubmit
    })
    if (event.defaultPrevented) event.stopPropagation()
  })
  const handleDraftChange = useLatestCallback((text: string, pos: number) => {
    writeComposerDraft(draftKey, text)
    picker.syncMentionQuery(text, pos, true)
  })
  const handleDismiss = useLatestCallback(() => {
    setSendError('')
    attachments.dismissNotice()
  })

  return (
    <div className="pointer-events-none relative shrink-0 bg-linear-to-t from-card via-card/90 via-12% to-transparent to-35% pb-5 pt-2">
      <div className="thread-content-column relative pointer-events-auto">
        {picker.pickerOpen && (
          <MentionPickerPopover
            workspace={{ projectId, threadId: threadId || null }}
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
          escapeAbortArmed={escapeAbortArmed}
          notice={attachments.notice}
          error={sendError || errorMessage}
          onDismiss={handleDismiss}
        />
        <ComposerQueueDock
          threadId={threadId}
          agents={agents}
          isDirectChat={Boolean(directAgent)}
          onError={setSendError}
        />
        <div
          {...containerHandlers}
          className={`composer-surface rounded-[22px] border px-3 pt-3.5 pb-2.5 shadow-md ${
            sessionDragOver
              ? 'border-dashed border-primary ring-2 ring-brand-soft'
              : 'border-border/65'
          }`}
        >
          {sessionDragOver && (
            <div className="mb-2 rounded-lg bg-brand-soft px-2.5 py-1 text-xs font-medium text-brand-text">
              {t('externalSessions.dropToMention', 'Drop to @-mention this session')}
            </div>
          )}
          <ComposerQuoteCard draftKey={draftKey} threadId={threadId} />
          <ComposerMarkdownComments draftKey={draftKey} submitting={isSubmitting} />
          <ComposerDiffRefStrip
            projectId={projectId}
            threadId={threadId}
            draftKey={draftKey}
            editor={editor}
            hidden={isSubmitting}
          />
          <ComposerAttachmentStrip
            items={attachments.items}
            submitting={isSubmitting}
            onRemove={attachments.removeAttachment}
          />
          <div onKeyDownCapture={handleKeyDownCapture}>
            <ComposerEditor
              key={draftKey}
              editor={editor}
              agents={agents}
              projectId={projectId}
              threadId={threadId}
              text={draft}
              disabled={isSubmitting || isSending}
              onChange={handleDraftChange}
              onCaret={(pos, text) => picker.syncMentionQuery(text, pos)}
              hint={
                directAgent
                  ? t('agent.messageNamed', { name: directAgent.name })
                  : t('workspace.composerPlaceholder')
              }
            />
          </div>
          <ComposerActionBar
            draftKey={draftKey}
            pickerAgents={pickerAgents}
            savingOptions={savingOptions}
            canSend={canSend && !isSubmitting}
            isRunning={isRunning}
            isAborting={isAborting}
            isSubmitting={isSubmitting}
            onPickFiles={attachments.addFiles}
            onChangeModel={onChangeModel}
            onPermission={onPermission}
            onSend={handleSubmit}
            onAbort={handleAbort}
          />
        </div>
      </div>
    </div>
  )
})
