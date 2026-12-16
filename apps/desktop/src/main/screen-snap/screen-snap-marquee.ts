import { randomUUID } from 'node:crypto'
import type { LongCapture } from './screen-inspector.js'
import type { ScreenSnapCandidate, ScreenSnapMarqueeState } from '@cowoo/shared'

export function marqueeTarget(
  candidate: ScreenSnapCandidate
): Extract<ScreenSnapMarqueeState, { phase: 'adjusting' }> {
  return {
    phase: 'adjusting',
    rect: candidate.rect,
    targetAppName: candidate.appName,
    targetPid: candidate.pid,
    targetWindowId: candidate.windowId
  }
}

export function longCaptureStage(candidate: ScreenSnapCandidate, image: LongCapture) {
  return {
    id: randomUUID(),
    image,
    context: {
      mode: 'region' as const,
      appName: candidate.appName,
      bundleId: candidate.bundleId,
      windowTitle: candidate.windowTitle,
      bounds: { width: image.width, height: image.height },
      scrollCapture: { screens: image.screens, frameCount: image.frameCount }
    }
  }
}
