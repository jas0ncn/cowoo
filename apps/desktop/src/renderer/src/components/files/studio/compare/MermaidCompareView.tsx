import type { ArtifactRevisionSummary } from '@cowoo/shared'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { currentMermaidTheme, observeMermaidTheme, renderMermaid } from '../../mermaid-renderer'
import { ArtifactCompareHeader } from './ArtifactCompareHeader'
import { TextDiffBody } from './TextDiffBody'
import { useRevisionRestore, useRevisionText } from './use-revision-content'

type MermaidCompareMode = 'visual' | 'source'
type MermaidPaneState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly svg: string }
  | { readonly status: 'error' }

function useMermaidSvg(code: string | null, theme: ReturnType<typeof currentMermaidTheme>) {
  const [state, setState] = useState<MermaidPaneState>({ status: 'loading' })

  useEffect(() => {
    if (code === null) {
      setState({ status: 'loading' })
      return
    }
    let cancelled = false
    setState({ status: 'loading' })
    void renderMermaid(code, theme)
      .then((svg) => {
        if (!cancelled) setState({ status: 'ready', svg })
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error' })
      })
    return () => {
      cancelled = true
    }
  }, [code, theme])

  return state
}

export function MermaidCompareView({
  threadId,
  artifactId,
  revision,
  currentCode,
  archived,
  onClose,
  onRestored
}: {
  readonly threadId: string
  readonly artifactId: string
  readonly revision: ArtifactRevisionSummary
  readonly currentCode: string
  readonly archived: boolean
  onClose(): void
  onRestored?(): void
}) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<MermaidCompareMode>('visual')
  const [theme, setTheme] = useState(currentMermaidTheme)
  const { text: beforeCode, error } = useRevisionText(threadId, artifactId, revision.id)
  const { restoring, restore } = useRevisionRestore(
    threadId,
    artifactId,
    revision.id,
    onClose,
    onRestored
  )

  useEffect(() => observeMermaidTheme(setTheme), [])

  const beforeState = useMermaidSvg(mode === 'visual' ? beforeCode : null, theme)
  const afterState = useMermaidSvg(mode === 'visual' ? currentCode : null, theme)

  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-mermaid-compare-view>
      <ArtifactCompareHeader
        revision={revision}
        archived={archived}
        restoring={restoring}
        activeMode={mode}
        modes={[
          { id: 'visual', label: t('studio.compareModeVisualSideBySide') },
          { id: 'source', label: t('studio.compareModeSourceDiff') }
        ]}
        onModeChange={setMode}
        onRestore={() => void restore()}
        onClose={onClose}
      />

      {error ? (
        <p className="p-4 text-xs text-destructive">{t('artifacts.requestFailed')}</p>
      ) : beforeCode === null ? (
        <p className="p-4 text-xs text-muted-foreground">{t('files.loading')}</p>
      ) : mode === 'source' ? (
        <TextDiffBody beforeText={beforeCode} currentText={currentCode} mode="inline" />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden bg-muted/20 p-3 md:grid-cols-2">
          {[
            { label: `v${revision.revNum}`, state: beforeState },
            { label: t('studio.currentVersion'), state: afterState }
          ].map((pane) => (
            <div
              key={pane.label}
              className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-background shadow-xs"
            >
              <div className="flex h-7 shrink-0 items-center border-b border-border bg-muted/30 px-2.5 text-[11px] font-medium text-muted-foreground">
                {pane.label}
              </div>
              <div className="grid min-h-0 flex-1 place-items-center overflow-auto p-4">
                {pane.state.status === 'loading' ? (
                  <p className="text-xs text-muted-foreground">{t('files.loading')}</p>
                ) : pane.state.status === 'error' ? (
                  <p className="text-xs text-destructive">
                    {t('files.mermaidError', 'Unable to render this diagram.')}
                  </p>
                ) : (
                  <div
                    className="mermaid-diagram max-w-full"
                    dangerouslySetInnerHTML={{ __html: pane.state.svg }}
                  />
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
