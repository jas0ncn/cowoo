import { randomUUID } from 'node:crypto'
import {
  ScreenCaptureContextSchema,
  type ScreenSnapCandidate,
  type ScreenCaptureContext
} from '@cowoo/shared'
import type { Display, Point } from 'electron'
import type { CaptureImage, ScreenInspectorAdapter } from './screen-inspector.js'

export type CapturedSelection = { id: string; context: ScreenCaptureContext; image?: CaptureImage }

export async function captureScreenSnapSelection(
  inspector: ScreenInspectorAdapter,
  candidate: ScreenSnapCandidate,
  point: Point,
  display: Display,
  canCapture: boolean,
  isCurrent: () => boolean,
  hideForFallback: () => Promise<void>
) {
  const { capture, ...extracted } = await inspector.extractContext(candidate, point, display)
  if (!isCurrent()) return
  const visual = candidate.elementRole === 'VisualBlock' || !!candidate.visualFingerprint
  if (extracted.targetGone || (visual && !capture)) return { issue: 'targetGone' } as const
  const image = visual
    ? capture
    : canCapture
      ? await inspector.captureRegion(candidate.rect, display, async () => {
          if (!isCurrent()) throw new Error('Selection discarded')
          await hideForFallback()
          if (!isCurrent()) throw new Error('Selection discarded')
        })
      : undefined
  if (!isCurrent()) return
  if (!image && !extracted.visibleText) return { issue: 'captureFailed' } as const
  const context = ScreenCaptureContextSchema.parse({
    ...candidate,
    elementLabel: undefined,
    ...extracted,
    bounds: {
      width: Math.max(1, Math.round(candidate.rect.width)),
      height: Math.max(1, Math.round(candidate.rect.height))
    }
  })
  return { id: randomUUID(), context, image } satisfies CapturedSelection
}
