import { useCallback, useEffect, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { daemonResponse } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'
import type { FileTabViewState } from '../file-tab-view-state'
import type { BrowserWorkspace } from '../use-workspace-file-request'
import { FileUnavailable } from '../WorkspaceImage'
import { ArtifactLoading, ArtifactNoticeBar } from './ArtifactStatusCard'
import { ArtifactViewport } from './ArtifactViewport'
import { downloadArtifact, exportImageAsPng2x, graphicBaseName } from './artifact-svg-export'
import { useSvgImage } from './use-svg-image'

export default function LargeSvgReadonlyPreview({
  workspace,
  path,
  reloadToken,
  viewStateRef
}: {
  workspace: BrowserWorkspace
  path: string
  reloadToken: number
  viewStateRef: RefObject<FileTabViewState | null>
}) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const { projectId, threadId } = workspace
  useEffect(() => {
    if (viewStateRef.current?.path !== path) {
      viewStateRef.current = { path, preview: true, lineRequest: undefined }
    }
  }, [path, viewStateRef])
  const load = useCallback(
    async (signal: AbortSignal) => {
      if (!daemon) throw new Error('Daemon unavailable')
      const params = new URLSearchParams({ path, reload: String(reloadToken) })
      if (threadId) params.set('threadId', threadId)
      const response = await daemonResponse(
        daemon,
        `/api/projects/${encodeURIComponent(projectId)}/files/image?${params}`,
        { signal }
      )
      return response.blob()
    },
    [daemon, projectId, threadId, path, reloadToken]
  )
  const result = useSvgImage(load)
  const name = path.split(/[\\/]/).pop() ?? path
  if (!result) return <ArtifactLoading>{t('files.loading')}</ArtifactLoading>
  if (result.status === 'error' || !result.image.naturalWidth || !result.image.naturalHeight) {
    return <FileUnavailable name={name} />
  }
  const size = { width: result.image.naturalWidth, height: result.image.naturalHeight }
  const baseName = graphicBaseName(name)
  return (
    <>
      <ArtifactNoticeBar>
        {t(
          'artifactPreview.svgReadOnly',
          'File exceeds 2 MB editing limit. Viewing in read-only image mode.'
        )}
      </ArtifactNoticeBar>
      <ArtifactViewport
        size={size}
        defaultSurface="checker"
        viewStateRef={viewStateRef}
        onExportSvg={() => downloadArtifact(result.blob, `${baseName}.svg`)}
        onExportPng={(surface) => exportImageAsPng2x(result.image, size, surface, baseName)}
      >
        <img
          src={result.url}
          width={size.width}
          height={size.height}
          alt={name}
          draggable={false}
          className="block h-full w-full"
        />
      </ArtifactViewport>
    </>
  )
}
