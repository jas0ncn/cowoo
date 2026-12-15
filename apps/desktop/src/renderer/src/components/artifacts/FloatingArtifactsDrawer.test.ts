import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ARTIFACTS_DRAWER_ID, FloatingArtifactsDrawer } from './FloatingArtifactsDrawer'

const readPreference = vi.hoisted(() => {
  const getItem = vi.fn<(key: string) => string | null>()
  vi.stubGlobal('localStorage', { getItem })
  return getItem
})

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal()),
  useTranslation: () => ({ t: (key: string) => key })
}))

it('excludes the drawer body from the native titlebar drag region in both modes', () => {
  for (const pinned of [false, true]) {
    readPreference.mockImplementation((key) =>
      key === 'cowoo.artifactsDrawer.pinned' ? String(pinned) : null
    )
    const html = renderToStaticMarkup(
      createElement(FloatingArtifactsDrawer, {
        projectId: 'project',
        threadId: 'thread',
        open: true,
        pendingDirect: false
      })
    )
    const drawer = new RegExp(`<nav\\b[^>]*id="${ARTIFACTS_DRAWER_ID}"[^>]*>`).exec(html)?.[0]
    expect(drawer).toContain(`data-pinned="${pinned}"`)
    expect(drawer).toMatch(/class="[^"]*\btitlebar-no-drag\b/)
  }
})
