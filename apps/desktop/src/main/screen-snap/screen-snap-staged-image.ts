import type { ScreenSnapCandidate } from '@cowoo/shared'
import type { CaptureImage, ScreenInspectorAdapter } from './screen-inspector.js'
import type { ScreenSnapHoverSampler } from './screen-snap-hover-sampler.js'

export class ScreenSnapStagedImage {
  private image?: CaptureImage

  constructor(
    private readonly inspector: ScreenInspectorAdapter,
    private readonly sampler: ScreenSnapHoverSampler
  ) {}

  set(image?: CaptureImage) {
    this.image = image
  }

  get() {
    const image = this.image
    return image ? { mimeType: image.mimeType, base64: image.bytes.toString('base64') } : null
  }

  appIcon(id: string | number, stageId?: string, selection?: ScreenSnapCandidate | null) {
    const pid = selection?.pid
    if (typeof id === 'number') {
      if (pid === id || this.sampler.hasPid(id)) return this.inspector.getAppIcon(id)
    } else if (id === stageId && pid) return this.inspector.getAppIcon(pid)
    return null
  }
}
