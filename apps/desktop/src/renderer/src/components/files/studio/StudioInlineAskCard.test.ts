import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  const storage = { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { localStorage: storage })
})

import { StudioInlineAskCard } from './StudioInlineAskCard'
import { StudioSelectionFloatingBar } from './StudioSelectionFloatingBar'
import { ImageSelectionTray } from './image/ImageSelectionTray'
import { VideoSelectionTray } from './video/VideoSelectionTray'

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal()),
  useTranslation: () => ({ t: (key: string) => key })
}))

describe('Finalized Artifact Studio minimal controls', () => {
  it('renders StudioSelectionFloatingBar with pure-text actions and zero kbd hints', () => {
    const html = renderToStaticMarkup(
      createElement(StudioSelectionFloatingBar, {
        onAsk: () => {},
        onAddToComposer: () => {},
        onClear: () => {}
      })
    )
    expect(html).toContain('data-studio-selection-bar')
    expect(html).toContain('studio.ask')
    expect(html).toContain('studio.addToComposer')
    expect(html).not.toContain('<kbd')
    expect(html).not.toMatch(/[↵◆✦⊹▣✂▢]/)
  })

  it('renders StudioInlineAskCard cleanly with stable Zustand selectors and batch selections', () => {
    const html = renderToStaticMarkup(
      createElement(StudioInlineAskCard, {
        projectId: 'proj-1',
        threadId: 'thread-1',
        selections: [
          {
            ref: {
              id: 'sel-1',
              kind: 'image-region',
              artifactPath: 'design/hero.png',
              displayPath: './design/hero.png',
              fileName: 'hero.png',
              label: '#1',
              shape: 'rect',
              regionIndex: 1,
              bboxNorm: { x: 0.1, y: 0.1, w: 0.4, h: 0.3 },
              bboxPx: { x: 100, y: 80, w: 380, h: 240 },
              imageSize: { width: 1000, height: 800 }
            }
          }
        ],
        onClose: () => {}
      })
    )
    expect(html).toContain('data-studio-inline-ask-card')
    expect(html).toContain('studio.askPlaceholder')
    expect(html).toContain('studio.send')
    expect(html).not.toContain('<kbd')
  })

  it('renders ImageSelectionTray and VideoSelectionTray cleanly without ornamental glyphs', () => {
    const imgTray = renderToStaticMarkup(
      createElement(ImageSelectionTray, {
        regions: [
          {
            id: 'r1',
            index: 1,
            bboxNorm: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
            bboxPx: { x: 10, y: 10, w: 20, h: 20 },
            imageSize: { width: 100, height: 100 }
          }
        ],
        focusedId: 'r1',
        onFocus: () => {},
        onRemove: () => {},
        onClear: () => {},
        onAddToComposer: () => {},
        onAsk: () => {}
      })
    )
    expect(imgTray).toContain('#1')
    expect(imgTray).toContain('studio.clear')
    expect(imgTray).toContain('studio.addToComposer')
    expect(imgTray).toContain('studio.ask')
    expect(imgTray).not.toMatch(/[↵◆✦⊹▣✂▢]/)

    const vidTray = renderToStaticMarkup(
      createElement(VideoSelectionTray, {
        items: [
          { id: 'v1', mode: 'point', startSec: 2.4, label: '00:02.4' },
          { id: 'v2', mode: 'range', startSec: 3.0, endSec: 6.5, label: '00:03.0–00:06.5' }
        ],
        focusedId: 'v1',
        onSelect: () => {},
        onRemove: () => {},
        onClear: () => {},
        onAddToComposer: () => {},
        onAsk: () => {}
      })
    )
    expect(vidTray).toContain('00:02.4')
    expect(vidTray).toContain('00:03.0–00:06.5')
    expect(vidTray).not.toMatch(/[↵◆✦⊹▣✂▢]/)
  })
})
