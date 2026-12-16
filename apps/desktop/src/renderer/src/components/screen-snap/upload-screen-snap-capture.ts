import type { DaemonRuntimeInfo, ScreenSnapBridge, ScreenSnapSessionState } from '@cowoo/shared'
import { uploadComposerAttachments } from '@/components/thread/composer-attachment-upload'

export async function uploadScreenSnapCapture(
  api: ScreenSnapBridge,
  daemon: DaemonRuntimeInfo,
  threadId: string,
  stage: ScreenSnapSessionState['stage'],
  signal: AbortSignal
) {
  if (!stage?.hasImage) return []
  const capture = await api.getCapture(stage.id)
  signal.throwIfAborted()
  if (!capture) throw new Error('Capture unavailable')
  const data = Uint8Array.fromBase64(capture.base64)
  const name = capture.mimeType === 'image/png' ? 'screen-selection.png' : 'screen-selection.jpg'
  const file = new File([data], name, { type: capture.mimeType })
  return uploadComposerAttachments(
    daemon,
    threadId,
    [
      {
        localId: stage.id,
        dedupKey: stage.id,
        previewUrl: null,
        file,
        name,
        mimeType: capture.mimeType,
        size: file.size,
        kind: 'image'
      }
    ],
    signal
  )
}
