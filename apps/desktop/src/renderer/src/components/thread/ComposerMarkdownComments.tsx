import { useComposerArtifactRefsStore } from '@/state/composer-artifact-refs'
import { useComposerQuotes } from '@/state/composer-quotes'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'
import { useEffect } from 'react'
import { ComposerArtifactSelectionStrip } from './ComposerArtifactSelectionStrip'
import { MarkdownCommentChips } from './MarkdownCommentChips'
import {
  emptyComments,
  removeMarkdownComments,
  useMarkdownComments
} from '@/state/markdown-comments'

export function useHasComposerReferences(draftKey: string) {
  const hasComments = useMarkdownComments((s) => Boolean(s.drafts[draftKey]?.length))
  const hasDiffRefs = useComposerDiffRefsStore((s) => Boolean(s.refsByDraft[draftKey]?.length))
  const hasArtifactRefs = useComposerArtifactRefsStore((s) =>
    Boolean(s.refsByDraft[draftKey]?.length)
  )
  const hasQuote = useComposerQuotes((s) => Boolean(s.drafts[draftKey]))
  return hasComments || hasDiffRefs || hasArtifactRefs || hasQuote
}

export function ComposerMarkdownComments({
  draftKey,
  submitting
}: {
  draftKey: string
  submitting: boolean
}) {
  const comments = useMarkdownComments((s) => s.drafts[draftKey] ?? emptyComments)
  useEffect(() => {
    useMarkdownComments.setState({ activeDraft: draftKey })
    return () => {
      if (useMarkdownComments.getState().activeDraft === draftKey) {
        useMarkdownComments.setState({ activeDraft: null })
      }
    }
  }, [draftKey])
  return (
    <>
      <ComposerArtifactSelectionStrip draftKey={draftKey} submitting={submitting} />
      <MarkdownCommentChips
        comments={comments}
        submitting={submitting}
        onRemove={(item) => removeMarkdownComments(draftKey, [item])}
      />
    </>
  )
}
