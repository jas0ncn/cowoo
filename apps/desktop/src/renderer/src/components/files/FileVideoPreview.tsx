import { MediaTicketResponseSchema, type FileBrowserPreview } from '@cowoo/shared'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'
import { FileDefaultAppButton } from './FileDefaultAppButton'
import { FileUnavailable } from './WorkspaceImage'
import type { BrowserWorkspace } from './use-workspace-file-request'

export default function FileVideoPreview({
  file,
  workspace,
  reloadToken
}: {
  file: Extract<FileBrowserPreview, { kind: 'video' }>
  workspace: BrowserWorkspace
  reloadToken: number
}) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [src, setSrc] = useState<string>()
  const [failed, setFailed] = useState(false)
  const { projectId, threadId } = workspace
  const path = file.workspacePath ?? file.path
  useEffect(() => {
    setSrc(undefined)
    setFailed(false)
    if (!file.playable || !daemon) return
    const abort = new AbortController()
    const params = new URLSearchParams({ path })
    if (threadId) params.set('threadId', threadId)
    void daemonFetch<unknown>(
      daemon,
      `/api/projects/${encodeURIComponent(projectId)}/files/media-ticket?${params}`,
      { method: 'POST', signal: abort.signal }
    )
      .then((raw) => {
        const ticket = MediaTicketResponseSchema.parse(raw)
        if (!/^\/api\/media\/[a-f0-9]{64}$/.test(ticket.url)) throw new Error('Invalid media URL')
        if (!abort.signal.aborted) setSrc(`http://${daemon.host}:${daemon.port}${ticket.url}`)
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true)
      })
    return () => abort.abort()
  }, [daemon, file.playable, path, projectId, reloadToken, threadId])
  if (!file.playable || failed) {
    return (
      <FileUnavailable name={path} hint={t('artifacts.videoUnavailable')}>
        <FileDefaultAppButton file={file} workspace={workspace} />
      </FileUnavailable>
    )
  }
  return src ? (
    <div className="grid min-h-0 flex-1 place-items-center overflow-auto p-4">
      <video
        aria-label={path.split('/').at(-1)}
        className="max-h-full max-w-full rounded-md"
        controls
        playsInline
        preload="metadata"
        src={src}
        onError={() => setFailed(true)}
      />
    </div>
  ) : (
    <p className="p-3 text-xs text-muted-foreground">{t('files.loading')}</p>
  )
}
