import type { EditorView } from '@codemirror/view'
import { WOO_AGENT_ID, WOO_THREAD_ID } from '@cowoo/shared'
import { ArrowUp, Settings2, Square } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ComposerEditor } from '@/components/thread/ComposerEditor'
import { ComposerQuoteCard } from '@/components/thread/MessageQuoteCard'
import { useUiShellStore } from '@/state/ui-shell-store'
import { WooStarters, WooPromptMenu } from './WooWelcome'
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
  const canSend = Boolean(
    !unavailable && configured && daemon && !sending && (draft.trim() || quote)
  )

  useEffect(() => {
    if (focus?.draftKey === draftKey) editor.current?.focus()
  }, [focus])

  function insertPrompt(prompt: string) {
    const view = editor.current
    if (!view || sending) return
    const end = view.state.doc.length
    const insert = end ? '\n' + prompt : prompt
    view.dispatch({
      changes: { from: end, insert },
      selection: { anchor: end + insert.length },
      scrollIntoView: true
    })
    view.focus()
  }

  const submit = async () => {
    if (!canSend || !daemon) return
    const sent = await useThreadMessagesStore
      .getState()
      .sendMessage(
        daemon,
        WOO_THREAD_ID,
        WOO_AGENT_ID,
        draft,
        undefined,
        undefined,
        undefined,
        undefined,
        quote
      )
    if (!sent) return
    onSent(sent)
    clearSentDraft(draftKey, draft)
    if (useComposerQuotes.getState().drafts[draftKey] === quote) setComposerQuote(draftKey)
  }

  return (
    <div
      className={
        welcome ? 'mx-auto w-[min(42rem,90%)] shrink-0' : 'thread-content-column shrink-0 pb-5 pt-2'
      }
    >
      <div
        className="woo-composer rounded-[22px] border border-transparent px-4 pt-4 pb-3"
        onKeyDownCapture={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
          if (!editor.current?.hasFocus) return
          event.preventDefault()
          void submit()
        }}
      >
        <ComposerQuoteCard draftKey={draftKey} threadId={WOO_THREAD_ID} />
        <ComposerEditor
          editor={editor}
          agents={EMPTY_AGENTS}
          threadId={WOO_THREAD_ID}
          text={draft}
          hint={t('woo.messageWoo', 'Message Woo…')}
          disabled={sending}
          onChange={(text) => writeComposerDraft(draftKey, text)}
          onCaret={() => undefined}
        />
        <div className="mt-1 flex items-center justify-end gap-2">
          {configured && <WooPromptMenu onPick={insertPrompt} disabled={sending} />}
          {configured === false && (
            <Button
              size="xs"
              variant="ghost"
              className="mr-auto h-auto min-w-0 whitespace-normal text-left text-brand-text"
              onClick={openSetup}
            >
              <Settings2 className="size-3.5" />
              {t('woo.configureToChat', 'Select an engine to start chatting with Woo.')}
            </Button>
          )}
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
            disabled={!canSend}
            onClick={() => void submit()}
          >
            <ArrowUp />
          </Button>
        </div>
      </div>
      {welcome && <WooStarters disabled={sending} onPick={insertPrompt} />}
    </div>
  )
}
