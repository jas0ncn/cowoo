import type { EditorView } from '@codemirror/view'
import { CHIEF_AGENT_ID, CHIEF_THREAD_ID } from '@cowoo/shared'
import { ArrowUp, Square } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ComposerEditor } from '@/components/thread/ComposerEditor'
import { ComposerQuoteCard } from '@/components/thread/MessageQuoteCard'
import { Button } from '@/components/ui/button'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'
import {
  clearSentDraft,
  composerDraftKey,
  useComposerDraft,
  writeComposerDraft
} from '@/state/composer-drafts'
import { setComposerQuote, useComposerQuotes } from '@/state/composer-quotes'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useThreadStatusStore } from '@/state/thread-status-store'
import { EMPTY_AGENTS, useWorkspaceStore } from '@/state/workspace-store'

const draftKey = composerDraftKey('', CHIEF_THREAD_ID)

export function ChiefComposer({ configured }: { configured: boolean }) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const editor = useRef<EditorView | null>(null)
  const draft = useComposerDraft(draftKey, '')
  const quote = useComposerQuotes((s) => s.drafts[draftKey])
  const sending = useThreadMessagesStore((s) => Boolean(s.sendingByThread[CHIEF_THREAD_ID]))
  const running = useThreadStatusStore((s) => s.byThreadId[CHIEF_THREAD_ID]?.status === 'running')
  const aborting = useThreadMessagesStore((s) => Boolean(s.abortingByThread[CHIEF_THREAD_ID]))
  const focus = useComposerDiffRefsStore((s) => s.focusTarget)
  const canSend = Boolean(configured && daemon && !sending && (draft.trim() || quote))

  useEffect(() => {
    if (focus?.draftKey === draftKey) editor.current?.focus()
  }, [focus])

  const submit = async () => {
    if (!canSend || !daemon) return
    const sent = await useThreadMessagesStore
      .getState()
      .sendMessage(
        daemon,
        CHIEF_THREAD_ID,
        CHIEF_AGENT_ID,
        draft,
        undefined,
        undefined,
        undefined,
        undefined,
        quote
      )
    if (!sent) return
    clearSentDraft(draftKey, draft)
    if (useComposerQuotes.getState().drafts[draftKey] === quote) setComposerQuote(draftKey)
  }

  return (
    <div className="thread-content-column shrink-0 pb-5 pt-2">
      <div
        className="rounded-[22px] border border-border/65 bg-card px-3 pt-3.5 pb-2.5 shadow-xs"
        onKeyDownCapture={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
          if (!editor.current?.hasFocus) return
          event.preventDefault()
          void submit()
        }}
      >
        <ComposerQuoteCard draftKey={draftKey} threadId={CHIEF_THREAD_ID} />
        <ComposerEditor
          editor={editor}
          agents={EMPTY_AGENTS}
          threadId={CHIEF_THREAD_ID}
          text={draft}
          hint={t('chief.messageChief', 'Message Chief…')}
          disabled={sending}
          onChange={(text) => writeComposerDraft(draftKey, text)}
          onCaret={() => undefined}
        />
        <div className="flex justify-end gap-2">
          {running && daemon && (
            <Button
              size="icon-sm"
              variant="outline"
              disabled={aborting}
              aria-label={t('workspace.stop', 'Stop')}
              onClick={() =>
                void useThreadMessagesStore.getState().abortThread(daemon, CHIEF_THREAD_ID)
              }
            >
              <Square />
            </Button>
          )}
          <Button
            size="icon-sm"
            aria-label={t('workspace.send', 'Send')}
            disabled={!canSend}
            onClick={() => void submit()}
          >
            <ArrowUp />
          </Button>
        </div>
      </div>
    </div>
  )
}
